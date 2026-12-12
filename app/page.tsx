import Catalog from "./catalog";
import ThemeSwitch from "./theme-switch";

export default function Home() {
  return (
    <main className="mx-auto min-h-dvh max-w-7xl px-5 py-10 sm:px-8 sm:py-14 lg:px-12">
      <header className="mb-8 flex items-start justify-between gap-3 border-b border-(--divider) pb-6 sm:mb-10 sm:pb-8">
        <h1 className="catalog-title font-black uppercase">TV Show Catalog</h1>
        <ThemeSwitch />
      </header>
      <Catalog />
      <footer className="mt-10 border-t border-(--divider) pt-5 text-sm">
        <a className="underline underline-offset-4 hover:text-(--accent-hover)" href="https://www.tvmaze.com/">
          Data from TVmaze
        </a>
      </footer>
    </main>
  );
}
