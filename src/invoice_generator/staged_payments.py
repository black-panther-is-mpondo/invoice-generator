"""Validated, file-backed workflows for a deposit and final-balance invoice."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator, model_validator

from .calculations import InvoiceCalculation, calculate_invoice, round_money
from .dates import due_date_for_issue_date
from .loader import (
    load_business_config,
    load_invoice_config,
    load_json,
    resolve_project_path,
)
from .models import (
    BusinessConfig,
    Customer,
    InvoiceConfig,
    InvoiceModel,
    LineItem,
    parse_decimal_string,
)
from .payment_receipts import (
    DEFAULT_PAYMENT_RECORD_DIR,
    PaymentRecord,
    create_payment_record,
    load_payment_record,
    record_full_payment,
)
from .renderer import (
    find_invoice_path,
    format_currency,
    invoice_filename,
    render_invoice,
)

StageStatus = Literal["not_invoiced", "unpaid", "paid"]


@dataclass(frozen=True, slots=True)
class ExistingDepositRecovery:
    """Validated historical deposit data that can be reviewed or registered."""

    business: BusinessConfig
    invoice: InvoiceConfig
    calculation: InvoiceCalculation
    original_invoice_path: Path


class DepositPayment(InvoiceModel):
    """A manually confirmed deposit payment; this does not process a transaction."""

    invoice_number: str = Field(min_length=1)
    amount_received: Decimal
    received_date: date
    payment_reference: str | None = None

    @field_validator("amount_received", mode="before")
    @classmethod
    def parse_amount_received(cls, value: object) -> Decimal:
        return parse_decimal_string(value)

    @model_validator(mode="after")
    def validate_amount_received(self) -> DepositPayment:
        if self.amount_received <= 0:
            raise ValueError("amount_received must be greater than zero")
        return self


class StagedProject(InvoiceModel):
    """Private state for a single project with one deposit and one final balance."""

    project_id: str = Field(min_length=1)
    customer_reference: str = Field(min_length=1)
    customer: Customer
    service_description: str = Field(min_length=1)
    project_total: Decimal
    deposit_percentage: Decimal
    deposit_invoice_number: str | None = None
    deposit_status: StageStatus = "not_invoiced"
    deposit_payment: DepositPayment | None = None
    final_invoice_number: str | None = None
    final_invoice_status: StageStatus = "not_invoiced"
    final_payment: DepositPayment | None = None

    @field_validator("project_total", "deposit_percentage", mode="before")
    @classmethod
    def parse_decimal_fields(cls, value: object) -> Decimal:
        return parse_decimal_string(value)

    @model_validator(mode="after")
    def validate_stages(self) -> StagedProject:
        if self.project_total <= 0:
            raise ValueError("project_total must be greater than zero")
        if not Decimal("0") < self.deposit_percentage < Decimal("100"):
            raise ValueError(
                "deposit_percentage must be greater than 0 and less than 100"
            )
        if not self.customer.email:
            raise ValueError("customer.email is required for a staged project")

        if self.deposit_invoice_number is None:
            if (
                self.deposit_status != "not_invoiced"
                or self.deposit_payment is not None
            ):
                raise ValueError(
                    "A deposit without an invoice must be marked not_invoiced."
                )
        elif self.deposit_status == "not_invoiced":
            raise ValueError("An invoiced deposit cannot be marked not_invoiced.")
        elif self.deposit_status == "paid":
            if self.deposit_payment is None:
                raise ValueError("A paid deposit requires a confirmed payment record.")
            if self.deposit_payment.invoice_number != self.deposit_invoice_number:
                raise ValueError(
                    "The deposit payment must reference the deposit invoice."
                )
            if self.deposit_payment.amount_received != self.deposit_amount:
                raise ValueError(
                    "The deposit payment must equal the full deposit amount."
                )
        elif self.deposit_payment is not None:
            raise ValueError("An unpaid deposit cannot include a payment record.")

        if self.final_invoice_number is None:
            if (
                self.final_invoice_status != "not_invoiced"
                or self.final_payment is not None
            ):
                raise ValueError(
                    "A final invoice without a number must be marked not_invoiced."
                )
        elif self.final_invoice_status == "not_invoiced":
            raise ValueError("A numbered final invoice cannot be marked not_invoiced.")
        elif self.final_invoice_number == self.deposit_invoice_number:
            raise ValueError(
                "The final invoice number must differ from the deposit invoice number."
            )
        elif self.final_invoice_status == "paid":
            if self.final_payment is None:
                raise ValueError(
                    "A paid final invoice requires a confirmed payment record."
                )
            if self.final_payment.invoice_number != self.final_invoice_number:
                raise ValueError("The final payment must reference the final invoice.")
            if self.final_payment.amount_received != self.remaining_balance:
                raise ValueError(
                    "The final payment must equal the full remaining balance."
                )
        elif self.final_payment is not None:
            raise ValueError("An unpaid final invoice cannot include a payment record.")
        return self

    @property
    def deposit_amount(self) -> Decimal:
        return round_money(
            self.project_total * self.deposit_percentage / Decimal("100")
        )

    @property
    def remaining_balance(self) -> Decimal:
        return round_money(self.project_total - self.deposit_amount)


def load_staged_project(path: str | Path) -> StagedProject:
    """Load and validate a private staged-project record."""
    return StagedProject.model_validate(load_json(path))


def save_staged_project(project: StagedProject, path: str | Path) -> Path:
    """Persist an updated staged-project record atomically."""
    destination = resolve_project_path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(f"{destination.suffix}.tmp")
    temporary.write_text(
        json.dumps(project.model_dump(mode="json"), indent=2) + "\n", encoding="utf-8"
    )
    temporary.replace(destination)
    return destination


def create_deposit_invoice(
    project_path: str | Path,
    invoice_path: str | Path,
    business_path: str | Path = "data/business.json",
    output_dir: str | Path = "output",
    payment_record_dir: str | Path = DEFAULT_PAYMENT_RECORD_DIR,
) -> Path:
    """Render the unpaid deposit invoice and then persist its invoice number."""
    project = load_staged_project(project_path)
    if project.deposit_invoice_number is not None:
        raise ValueError("A deposit invoice has already been created for this project.")

    business = load_business_config(business_path)
    template = load_invoice_config(invoice_path)
    invoice = _deposit_invoice(project, template, business.currency)
    calculation = calculate_invoice(invoice)
    destination = render_invoice(
        business, invoice, calculation, output_dir, prototype=False
    )
    create_payment_record(
        business,
        invoice,
        calculation,
        payment_record_dir,
        payment_purpose=f"Upfront deposit for {project.service_description}",
        receipt_status="DEPOSIT RECEIVED",
        remaining_balance=project.remaining_balance,
    )
    save_staged_project(
        _updated_project(
            project,
            deposit_invoice_number=invoice.invoice_number,
            deposit_status="unpaid",
        ),
        project_path,
    )
    return destination


def preview_existing_deposit(
    project_path: str | Path,
    invoice_path: str | Path,
    business_path: str | Path = "data/business.json",
    output_dir: str | Path = "output",
    payment_record_dir: str | Path = DEFAULT_PAYMENT_RECORD_DIR,
) -> Path:
    """Render a non-customer-facing reconstruction of an issued deposit invoice."""
    recovery = _prepare_existing_deposit_recovery(
        project_path,
        invoice_path,
        business_path,
        output_dir,
        payment_record_dir,
    )
    reconstruction_dir = resolve_project_path(output_dir) / "internal-reconstructions"
    return render_invoice(
        recovery.business,
        recovery.invoice,
        recovery.calculation,
        reconstruction_dir,
        prototype=False,
    )


def register_existing_deposit(
    project_path: str | Path,
    invoice_path: str | Path,
    *,
    reconstruction_confirmed: bool,
    business_path: str | Path = "data/business.json",
    output_dir: str | Path = "output",
    payment_record_dir: str | Path = DEFAULT_PAYMENT_RECORD_DIR,
) -> PaymentRecord:
    """Register a missing immutable payment snapshot after a reviewed reconstruction."""
    if not reconstruction_confirmed:
        raise ValueError(
            "Confirm that the internal reconstruction matches the issued invoice before "
            "registering its payment record."
        )

    recovery = _prepare_existing_deposit_recovery(
        project_path,
        invoice_path,
        business_path,
        output_dir,
        payment_record_dir,
    )
    reconstruction_path = (
        resolve_project_path(output_dir)
        / "internal-reconstructions"
        / invoice_filename(
            recovery.invoice.invoice_number, recovery.invoice.customer.name
        )
    )
    if not reconstruction_path.is_file():
        raise FileNotFoundError(
            "Internal reconstruction not found. Run preview_existing_deposit and review "
            f"it before registration: {reconstruction_path}"
        )

    project = load_staged_project(project_path)
    return create_payment_record(
        recovery.business,
        recovery.invoice,
        recovery.calculation,
        payment_record_dir,
        payment_purpose=f"Upfront deposit for {project.service_description}",
        receipt_status="DEPOSIT RECEIVED",
        remaining_balance=project.remaining_balance,
    )


def record_deposit_payment(
    project_path: str | Path,
    invoice_number: str,
    amount_received: str,
    received_date: str | date,
    payment_reference: str | None = None,
    payment_record_dir: str | Path = DEFAULT_PAYMENT_RECORD_DIR,
) -> StagedProject:
    """Manually record a full confirmed deposit payment exactly once."""
    project = load_staged_project(project_path)
    if project.deposit_invoice_number is None:
        raise ValueError("Create the deposit invoice before recording a payment.")
    if project.deposit_status == "paid" or project.deposit_payment is not None:
        raise ValueError(
            "A deposit payment has already been recorded for this project."
        )
    if invoice_number != project.deposit_invoice_number:
        raise ValueError(
            "The payment invoice number does not match the deposit invoice."
        )

    payment = DepositPayment.model_validate(
        {
            "invoice_number": invoice_number,
            "amount_received": amount_received,
            "received_date": received_date,
            "payment_reference": payment_reference,
        }
    )
    if payment.amount_received != project.deposit_amount:
        raise ValueError(
            "The received amount must equal the full deposit before invoicing the balance."
        )

    record_full_payment(
        payment_record_dir,
        invoice_number,
        amount_received,
        received_date,
        payment_reference,
    )
    updated = _updated_project(project, deposit_status="paid", deposit_payment=payment)
    save_staged_project(updated, project_path)
    return updated


def create_final_balance_invoice(
    project_path: str | Path,
    invoice_number: str,
    issue_date: str | date,
    business_path: str | Path = "data/business.json",
    output_dir: str | Path = "output",
    payment_record_dir: str | Path = DEFAULT_PAYMENT_RECORD_DIR,
) -> Path:
    """Render the final unpaid balance only after the deposit is fully confirmed."""
    project = load_staged_project(project_path)
    if project.deposit_status != "paid":
        raise ValueError(
            "Confirm the full deposit payment before creating the final-balance invoice."
        )
    if project.final_invoice_number is not None:
        raise ValueError(
            "A final-balance invoice has already been created for this project."
        )
    if invoice_number == project.deposit_invoice_number:
        raise ValueError(
            "The final invoice number must differ from the deposit invoice number."
        )

    business = load_business_config(business_path)
    invoice = _final_balance_invoice(
        project, invoice_number, issue_date, business.currency
    )
    calculation = calculate_invoice(invoice)
    destination = render_invoice(
        business, invoice, calculation, output_dir, prototype=False
    )
    create_payment_record(
        business,
        invoice,
        calculation,
        payment_record_dir,
        payment_purpose=f"Final balance for {project.service_description}",
        remaining_balance=Decimal("0.00"),
    )
    save_staged_project(
        _updated_project(
            project,
            final_invoice_number=invoice.invoice_number,
            final_invoice_status="unpaid",
        ),
        project_path,
    )
    return destination


def record_final_balance_payment(
    project_path: str | Path,
    invoice_number: str,
    amount_received: str,
    received_date: str | date,
    payment_reference: str | None = None,
    payment_record_dir: str | Path = DEFAULT_PAYMENT_RECORD_DIR,
) -> StagedProject:
    """Manually record the final invoice only when its full balance is confirmed."""
    project = load_staged_project(project_path)
    if project.final_invoice_number is None:
        raise ValueError("Create the final-balance invoice before recording a payment.")
    if project.final_invoice_status == "paid" or project.final_payment is not None:
        raise ValueError(
            "A final-balance payment has already been recorded for this project."
        )
    if invoice_number != project.final_invoice_number:
        raise ValueError("The payment invoice number does not match the final invoice.")

    payment = DepositPayment.model_validate(
        {
            "invoice_number": invoice_number,
            "amount_received": amount_received,
            "received_date": received_date,
            "payment_reference": payment_reference,
        }
    )
    if payment.amount_received != project.remaining_balance:
        raise ValueError(
            "The received amount must equal the full remaining balance before recording payment."
        )

    record_full_payment(
        payment_record_dir,
        invoice_number,
        amount_received,
        received_date,
        payment_reference,
    )
    updated = _updated_project(
        project, final_invoice_status="paid", final_payment=payment
    )
    save_staged_project(updated, project_path)
    return updated


def _deposit_invoice(
    project: StagedProject, template: InvoiceConfig, currency: str
) -> InvoiceConfig:
    if (
        template.customer.name != project.customer.name
        or template.customer.email != project.customer.email
    ):
        raise ValueError(
            "The deposit invoice template customer must match the staged project."
        )
    return InvoiceConfig(
        invoice_number=template.invoice_number,
        issue_date=template.issue_date,
        due_date=due_date_for_issue_date(template.issue_date),
        customer=project.customer,
        items=[
            LineItem(
                description=(
                    f"{project.service_description} - upfront deposit "
                    f"({project.deposit_percentage:g}%)"
                ),
                quantity="1",
                unit_price=f"{project.deposit_amount:.2f}",
            )
        ],
        notes=(
            f"Full agreed project value: {format_currency(project.project_total, currency)}. "
            f"Upfront deposit: {project.deposit_percentage:g}% "
            f"({format_currency(project.deposit_amount, currency)}). "
            f"Remaining balance after the deposit: "
            f"{format_currency(project.remaining_balance, currency)}. "
            "The deposit is required before website design and development begins."
        ),
    )


def _final_balance_invoice(
    project: StagedProject,
    invoice_number: str,
    issue_date: str | date,
    currency: str,
) -> InvoiceConfig:
    assert project.deposit_invoice_number is not None
    return InvoiceConfig(
        invoice_number=invoice_number,
        issue_date=issue_date,
        customer=project.customer,
        items=[
            LineItem(
                description=f"{project.service_description} - final outstanding balance",
                quantity="1",
                unit_price=f"{project.remaining_balance:.2f}",
            )
        ],
        notes=(
            f"Full agreed project value: {format_currency(project.project_total, currency)}. "
            f"Deposit previously received: {format_currency(project.deposit_amount, currency)} "
            f"(deposit invoice {project.deposit_invoice_number}). "
            f"Remaining amount payable: {format_currency(project.remaining_balance, currency)}."
        ),
    )


def _prepare_existing_deposit_recovery(
    project_path: str | Path,
    invoice_path: str | Path,
    business_path: str | Path,
    output_dir: str | Path,
    payment_record_dir: str | Path,
) -> ExistingDepositRecovery:
    """Validate source data before reconstructing a historical deposit invoice."""
    project = load_staged_project(project_path)
    if project.deposit_invoice_number is None:
        raise ValueError("The staged project has no assigned deposit invoice number.")
    if project.deposit_status == "paid":
        try:
            load_payment_record(payment_record_dir, project.deposit_invoice_number)
        except FileNotFoundError as error:
            raise ValueError(
                "The deposit is marked paid but its payment record is missing. Review the "
                "inconsistent project state; do not recover or register it automatically."
            ) from error
        raise ValueError(
            "The deposit is already marked paid. Historical recovery is not applicable."
        )
    if project.deposit_status != "unpaid" or project.deposit_payment is not None:
        raise ValueError(
            "Historical recovery requires an unpaid deposit with no recorded payment."
        )

    original_invoice_path = find_invoice_path(
        output_dir, project.deposit_invoice_number, project.customer.name
    )
    if original_invoice_path is None:
        raise FileNotFoundError(
            "The issued deposit invoice PDF is required for recovery but was not found: "
            f"{resolve_project_path(output_dir)}"
        )

    business = load_business_config(business_path)
    template = load_invoice_config(invoice_path)
    invoice = _deposit_invoice(project, template, business.currency)
    template_calculation = calculate_invoice(template)
    calculation = calculate_invoice(invoice)
    expected_due_date = due_date_for_issue_date(template.issue_date)

    if template.invoice_number != project.deposit_invoice_number:
        raise ValueError(
            "Recovery invoice number does not match the staged project's assigned deposit "
            "invoice number. Review the historical source configuration."
        )
    if template.customer != project.customer:
        raise ValueError(
            "Recovery customer does not match the staged project. Review the historical "
            "source configuration."
        )
    if template.due_date != expected_due_date:
        raise ValueError(
            "Recovery due date does not match the required two-day deposit terms. Review "
            "the historical source configuration."
        )
    if template_calculation.total_payable != project.deposit_amount:
        raise ValueError(
            "Recovery source total does not match the staged project's deposit amount. "
            "Review the historical source configuration."
        )
    if (
        invoice.invoice_number != template.invoice_number
        or invoice.customer != template.customer
        or invoice.issue_date != template.issue_date
        or invoice.due_date != template.due_date
        or invoice.items[0].unit_price != project.deposit_amount
        or calculation.total_payable != template_calculation.total_payable
    ):
        raise ValueError(
            "Reconstructed invoice details differ from the expected issued invoice. Review "
            "the historical source configuration."
        )
    try:
        existing_record = load_payment_record(
            payment_record_dir, project.deposit_invoice_number
        )
    except FileNotFoundError:
        pass
    else:
        if existing_record.payment is not None:
            raise ValueError(
                "The payment record already contains a confirmed payment while the staged "
                "project is unpaid. Review the inconsistent state before proceeding."
            )
    return ExistingDepositRecovery(
        business=business,
        invoice=invoice,
        calculation=calculation,
        original_invoice_path=original_invoice_path,
    )


def _updated_project(project: StagedProject, **changes: object) -> StagedProject:
    """Revalidate a persisted-state transition rather than mutating it in place."""
    return StagedProject.model_validate(project.model_dump(mode="json") | changes)
