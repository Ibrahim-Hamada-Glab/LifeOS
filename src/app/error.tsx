"use client";

/** Keeps the app shell in place when a page fails, so an ended guest is still sent back to the login. */
export default function PageError() {
  return (
    <div role="alert" className="mx-auto max-w-md space-y-3 py-16 text-center">
      <p className="text-sm font-medium">This page could not be loaded.</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="h-10 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"
      >
        Try again
      </button>
    </div>
  );
}
