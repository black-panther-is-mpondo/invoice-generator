import { HashRouter, Link, Route, Routes } from 'react-router';

export function App() {
  return (
    <HashRouter>
      <main className="mx-auto grid min-h-dvh max-w-xl place-items-center px-4 py-10 sm:px-6">
        <div className="w-full space-y-3 rounded-xl border border-border bg-card p-6 text-card-foreground sm:p-10">
          <Routes>
            <Route
              path="/"
              element={
                <>
                  <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                    Invoice Generator
                  </h1>
                  <p className="text-muted-foreground">
                    Application foundation is running.
                  </p>
                </>
              }
            />
            <Route
              path="*"
              element={
                <>
                  <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                    Page not found
                  </h1>
                  <Link
                    className="inline-block underline underline-offset-4"
                    to="/"
                  >
                    Return to Invoice Generator
                  </Link>
                </>
              }
            />
          </Routes>
        </div>
      </main>
    </HashRouter>
  );
}
