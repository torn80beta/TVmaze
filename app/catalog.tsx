"use client";

import Image from "next/image";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";

const showsUrl = "https://api.tvmaze.com/shows";
const catalogUrl = `${showsUrl}?page=0`;
const cardCount = 20;
const castCount = 6;
const requestTimeout = 15_000;
const searchDelay = 500;
const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

type Show = {
  id: number;
  name: string;
  poster: string;
  genres: string[];
  year?: string;
  rating?: number;
  summary: string[];
  status?: string;
  premiered?: string;
  ended?: string;
  runtime?: number;
  network?: string;
  platform?: string;
};

type CastMember = { actor: string; character: string };

type CatalogState =
  | { status: "loading" | "error" }
  | { status: "ready"; shows: Show[] };

function readRecord(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

function readText(value: unknown) {
  if (typeof value === "string") {
    const text = value.trim();
    if (text && !/^(null|undefined)$/i.test(text)) return text;
  }
}

function readDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;

  const date = new Date(value);
  if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(value)) return value;
}

function readRuntime(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
}

function readSummary(value: unknown) {
  if (typeof value !== "string") return [];

  // Template content stays inert. Only its text is rendered.
  const template = document.createElement("template");
  template.innerHTML = value;
  for (const element of template.content.querySelectorAll("script, style, template")) element.remove();
  for (const lineBreak of template.content.querySelectorAll("br")) lineBreak.replaceWith("\n");
  for (const paragraph of template.content.querySelectorAll("p, div, li")) paragraph.after("\n\n");

  return (template.content.textContent ?? "").split(/\n\s*\n/).flatMap((paragraph) => {
    const text = readText(paragraph.replace(/\s+/g, " "));
    return text ? [text] : [];
  });
}

function readShows(payload: unknown): Show[] {
  if (!Array.isArray(payload)) {
    throw new Error("TVmaze returned an invalid show list.");
  }

  const shows: Show[] = [];
  const ids = new Set<number>();

  for (const entry of payload) {
    const show = readRecord(entry);
    const poster = readRecord(show?.image)?.medium;
    const name = readText(show?.name);

    if (
      !show ||
      typeof show.id !== "number" ||
      !Number.isSafeInteger(show.id) ||
      ids.has(show.id) ||
      !name ||
      typeof poster !== "string" ||
      !poster.startsWith("https://static.tvmaze.com/uploads/images/")
    ) {
      continue;
    }

    const average = readRecord(show.rating)?.average;
    const premiered = readDate(show.premiered);
    shows.push({
      id: show.id,
      name,
      poster,
      genres: Array.isArray(show.genres)
        ? show.genres.map(readText).filter((genre): genre is string => genre !== undefined)
        : [],
      year: premiered?.slice(0, 4),
      rating: typeof average === "number" && Number.isFinite(average) ? average : undefined,
      summary: readSummary(show.summary),
      status: readText(show.status),
      premiered,
      ended: readDate(show.ended),
      runtime: readRuntime(show.averageRuntime) ?? readRuntime(show.runtime),
      network: readText(readRecord(show.network)?.name),
      platform: readText(readRecord(show.webChannel)?.name),
    });
    ids.add(show.id);

    if (shows.length === cardCount) {
      return shows;
    }
  }

  throw new Error("TVmaze returned too few shows with posters.");
}

function readCast(payload: unknown): CastMember[] {
  if (!Array.isArray(payload)) return [];

  const cast: CastMember[] = [];
  for (const entry of payload) {
    const member = readRecord(entry);
    const actor = readText(readRecord(member?.person)?.name);
    const character = readText(readRecord(member?.character)?.name);
    if (actor && character) cast.push({ actor, character });
    if (cast.length === castCount) break;
  }
  return cast;
}

function ShowCard({ show, onSelect }: { show: Show; onSelect: (show: Show, trigger: HTMLButtonElement) => void }) {
  const titleButton = useRef<HTMLButtonElement>(null);
  const [posterFailed, setPosterFailed] = useState(false);

  return (
    <li className="min-w-0">
      <article
        className="show-card h-full rounded-xl bg-(--surface) ring-1 ring-inset ring-(--card-border)"
        onClick={() => {
          const trigger = titleButton.current;
          if (trigger) onSelect(show, trigger);
        }}
      >
        <div className="relative grid aspect-[21/29] place-items-center overflow-hidden rounded-t-xl bg-(--poster)">
          {posterFailed ? (
            <span className="px-2 text-center text-sm text-(--muted-text)">Poster unavailable</span>
          ) : (
            <Image
              src={show.poster}
              alt=""
              fill
              unoptimized
              className="object-cover"
              onError={() => setPosterFailed(true)}
            />
          )}
        </div>
        <div className="show-card-info p-3 sm:p-4">
          <h2 className="text-base leading-tight font-bold text-(--text) sm:text-lg">
            <button
              ref={titleButton}
              className="cursor-pointer text-left focus-visible:outline-none"
              type="button"
              aria-haspopup="dialog"
            >
              {show.name}
            </button>
          </h2>
          {show.genres.length > 0 && (
            <p className="text-sm leading-snug text-(--muted-text)">{show.genres.join(" · ")}</p>
          )}
          <div className="show-card-meta flex flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums">
            {show.year && <time dateTime={show.year}>{show.year}</time>}
            {show.rating !== undefined && (
              <span className="font-semibold">
                <span className="sr-only">Rating </span>{show.rating.toFixed(1)}/10
              </span>
            )}
          </div>
        </div>
      </article>
    </li>
  );
}

function isOutsideDialog(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;

  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
}

function ShowDialog({ show, onClose }: { show: Show; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const startedOutside = useRef(false);
  const [cast, setCast] = useState<CastMember[]>([]);
  const [posterFailed, setPosterFailed] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;

    if (!element.open) element.showModal();
    closeButton.current?.focus();

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), requestTimeout);
    async function loadCast() {
      try {
        const response = await fetch(`${showsUrl}/${show.id}/cast`, { signal: controller.signal });
        if (!response.ok) return;

        const members = readCast(await response.json());
        if (element?.open && !controller.signal.aborted) setCast(members);
      } catch {
        // Keep the cast section hidden if its request fails.
      } finally {
        window.clearTimeout(timeout);
      }
    }

    void loadCast();
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [show.id]);

  const details = [
    ["Genres", show.genres.join(", ")],
    ["Rating", show.rating !== undefined ? `${show.rating.toFixed(1)}/10` : undefined],
    ["Status", show.status],
    ["Premiered", show.premiered && dateFormat.format(new Date(show.premiered))],
    ["Ended", show.ended && dateFormat.format(new Date(show.ended))],
    ["Episode runtime", show.runtime && `${show.runtime} min`],
    ["Network", show.network],
    ["Streaming platform", show.platform],
  ].filter(([, value]) => value);

  return (
    <dialog
      className="show-dialog"
      ref={dialog}
      aria-labelledby="show-dialog-title"
      onClose={onClose}
      onPointerDown={(event) => { startedOutside.current = isOutsideDialog(event); }}
      onClick={(event) => {
        if (startedOutside.current && isOutsideDialog(event)) event.currentTarget.close();
        startedOutside.current = false;
      }}
    >
      <header className="show-dialog-header">
        <h2 id="show-dialog-title" className="min-w-0 text-xl font-bold break-words sm:text-2xl">{show.name}</h2>
        <button
          ref={closeButton}
          className="rounded-md border border-(--control-border) px-3 py-2 font-semibold text-(--accent) hover:bg-(--poster) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          type="button"
          onClick={() => dialog.current?.close()}
        >
          Close
        </button>
      </header>
      <div className="show-dialog-body" data-poster={!posterFailed}>
        {!posterFailed && (
          <Image
            className="show-dialog-poster"
            src={show.poster}
            alt=""
            width={210}
            height={295}
            unoptimized
            onError={() => setPosterFailed(true)}
          />
        )}
        <div className="min-w-0 space-y-5 wrap-anywhere">
          {show.summary.length > 0 && (
            <div className="space-y-2">
              {show.summary.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
            </div>
          )}
          {details.length > 0 && (
            <dl className="space-y-2">
              {details.map(([label, value]) => (
                <div key={label} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
                  <dt className="font-semibold">{label}</dt>
                  <dd className="text-(--muted-text)">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {cast.length > 0 && (
            <section aria-labelledby="show-cast-title">
              <h3 id="show-cast-title" className="mb-2 font-bold">Cast</h3>
              <ul className="space-y-1">
                {cast.map(({ actor, character }, index) => (
                  <li key={index}><span className="font-semibold">{actor}</span> as {character}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
}

function CatalogLoading() {
  return (
    <>
      <p className="mb-4 text-sm" role="status">Loading TV shows…</p>
      <div className="catalog-grid" aria-hidden="true">
        {Array.from({ length: cardCount }, (_, index) => (
          <div key={index} className="overflow-hidden rounded-xl bg-(--surface) motion-safe:animate-pulse">
            <div className="aspect-[21/29] bg-(--placeholder)" />
            <div className="space-y-2 p-3 sm:p-4">
              <div className="h-4 w-3/4 rounded bg-(--placeholder-highlight)" />
              <div className="h-3 w-2/3 rounded bg-(--placeholder)" />
              <div className="h-3 w-1/3 rounded bg-(--placeholder)" />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

export default function Catalog() {
  const [state, setState] = useState<CatalogState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [titleFilter, setTitleFilter] = useState("");
  const [selectedShow, setSelectedShow] = useState<Show | null>(null);
  const catalogGrid = useRef<HTMLUListElement>(null);
  const cardTrigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setTitleFilter(search.trim().toLowerCase());
    }, searchDelay);
    return () => window.clearTimeout(timeout);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), requestTimeout);
    let disposed = false;

    async function loadShows() {
      try {
        const response = await fetch(catalogUrl, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`TVmaze returned HTTP ${response.status}.`);
        }

        const shows = readShows(await response.json());
        controller.signal.throwIfAborted();
        setState({ status: "ready", shows });
      } catch {
        if (!disposed) {
          setState({ status: "error" });
        }
      } finally {
        window.clearTimeout(timeout);
      }
    }

    void loadShows();
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);

  useLayoutEffect(() => {
    const grid = catalogGrid.current;
    if (!grid || CSS.supports("grid-template-rows", "subgrid")) return;

    const cards = Array.from(grid.children).flatMap((card) => {
      const title = card.querySelector<HTMLHeadingElement>("h2");
      return title ? [{ card, title }] : [];
    });

    function clearTitleHeights() {
      for (const { title } of cards) title.style.minBlockSize = "";
    }

    function alignTitles() {
      clearTitleHeights();
      const rows = new Map<number, { height: number; titles: HTMLHeadingElement[] }>();
      for (const { card, title } of cards) {
        const top = card.getBoundingClientRect().top;
        const row = rows.get(top) ?? { height: 0, titles: [] };
        row.height = Math.max(row.height, title.getBoundingClientRect().height);
        row.titles.push(title);
        rows.set(top, row);
      }

      for (const { height, titles } of rows.values()) {
        for (const title of titles) title.style.minBlockSize = `${height}px`;
      }
    }

    alignTitles();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        alignTitles();
      });
    });
    observer.observe(grid);
    for (const { title } of cards) {
      const button = title.querySelector("button");
      if (button) observer.observe(button);
    }

    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      clearTitleHeights();
    };
  }, [state, titleFilter]);

  if (state.status === "ready") {
    const matchingShows = state.shows.filter((show) => show.name.toLowerCase().includes(titleFilter));

    return (
      <>
        <div className="mb-6 max-w-sm">
          <label className="mb-2 block font-semibold" htmlFor="catalog-search">Search by title</label>
          <input
            ref={searchInput}
            className="w-full rounded-md border border-(--control-border) bg-(--surface) px-3 py-2 text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
            id="catalog-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div role="status">
          {matchingShows.length === 0 && <p>No TV shows found.</p>}
        </div>
        {matchingShows.length > 0 && (
          <ul ref={catalogGrid} className="catalog-grid" aria-label="TV shows">
            {matchingShows.map((show) => (
              <ShowCard key={show.id} show={show} onSelect={(selection, trigger) => {
                cardTrigger.current = trigger;
                setSelectedShow(selection);
              }} />
            ))}
          </ul>
        )}
        {selectedShow && (
          <ShowDialog key={selectedShow.id} show={selectedShow} onClose={() => {
            setSelectedShow(null);
            const trigger = cardTrigger.current;
            (trigger?.isConnected ? trigger : searchInput.current)?.focus();
          }} />
        )}
      </>
    );
  }

  if (state.status === "error") {
    return (
      <div className="rounded-xl border border-(--panel-border) bg-(--surface) px-5 py-10 text-center">
        <p className="mb-4 text-(--text)" role="alert">Unable to load TV shows. Please try again.</p>
        <button
          className="cursor-pointer rounded-md bg-(--accent) px-4 py-2 font-semibold text-(--on-accent) hover:bg-(--accent-hover) focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--accent)"
          onClick={() => {
            setState({ status: "loading" });
            setAttempt((current) => current + 1);
          }}
          type="button"
        >
          Try again
        </button>
      </div>
    );
  }

  return <CatalogLoading />;
}
