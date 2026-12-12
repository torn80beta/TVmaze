"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

const catalogUrl = "https://api.tvmaze.com/shows?page=0";
const cardCount = 20;
const requestTimeout = 15_000;
const searchDelay = 500;

type Show = {
  id: number;
  name: string;
  poster: string;
  genres: string[];
  year?: string;
  rating?: number;
};

type CatalogState =
  | { status: "loading" | "error" }
  | { status: "ready"; shows: Show[] };

function readRecord(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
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

    if (
      !show ||
      typeof show.id !== "number" ||
      !Number.isSafeInteger(show.id) ||
      ids.has(show.id) ||
      typeof show.name !== "string" ||
      !show.name.trim() ||
      typeof poster !== "string" ||
      !poster.startsWith("https://static.tvmaze.com/uploads/images/")
    ) {
      continue;
    }

    const average = readRecord(show.rating)?.average;
    shows.push({
      id: show.id,
      name: show.name,
      poster,
      genres: Array.isArray(show.genres)
        ? show.genres.filter((genre): genre is string => typeof genre === "string" && Boolean(genre.trim()))
        : [],
      year: typeof show.premiered === "string" ? /^\d{4}(?=-)/.exec(show.premiered)?.[0] : undefined,
      rating: typeof average === "number" && Number.isFinite(average) ? average : undefined,
    });
    ids.add(show.id);

    if (shows.length === cardCount) {
      return shows;
    }
  }

  throw new Error("TVmaze returned too few shows with posters.");
}

function ShowCard({ show }: { show: Show }) {
  const [posterFailed, setPosterFailed] = useState(false);

  return (
    <li className="min-w-0">
      <article className="h-full overflow-hidden rounded-xl bg-(--surface) ring-1 ring-inset ring-(--card-border)">
        <div className="relative grid aspect-[21/29] place-items-center bg-(--poster)">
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
        <div className="space-y-2 p-3 sm:p-4">
          <h2 className="text-base leading-tight font-bold text-(--text) sm:text-lg">{show.name}</h2>
          {show.genres.length > 0 && (
            <p className="text-sm leading-snug text-(--muted-text)">{show.genres.join(" · ")}</p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums">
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

  if (state.status === "ready") {
    const matchingShows = state.shows.filter((show) => show.name.toLowerCase().includes(titleFilter));

    return (
      <>
        <div className="mb-6 max-w-sm">
          <label className="mb-2 block font-semibold" htmlFor="catalog-search">Search by title</label>
          <input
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
          <ul className="catalog-grid" aria-label="TV shows">
            {matchingShows.map((show) => <ShowCard key={show.id} show={show} />)}
          </ul>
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
