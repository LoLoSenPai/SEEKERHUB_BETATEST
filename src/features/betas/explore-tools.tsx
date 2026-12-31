"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ArrowRight, Check, ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import { audiences, categories, exploreUrl, type ExploreFilters } from "./catalog";
import styles from "./explore.module.css";

export function ExploreTools({ filters }: { filters: ExploreFilters }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [expanded, setExpanded] = useState(Boolean(filters.category || filters.access));
  const active = Number(!!filters.category) + Number(!!filters.access);
  function filter(form: HTMLFormElement, category = filters.category, resetSearch = false) {
    const data = new FormData(form);
    const q = resetSearch ? "" : String(data.get("q") || "").trim();
    const access = (data.get("access") || null) as ExploreFilters["access"];
    start(() => router.push(exploreUrl({ category, q, access }), { scroll: false }));
  }

  return <form className={styles.tools} action="/explore" method="get" role="search" aria-label="Find a beta" aria-busy={pending}
    onSubmit={event => {
      event.preventDefault();
      filter(event.currentTarget);
    }}>
    <button className={styles.toggle} type="button" aria-controls="beta-categories beta-access"
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <SlidersHorizontal size={16} aria-hidden />Filters{active > 0 && " (" + active + ")"}
    </button>
    <div id="beta-categories" className={styles.categories} role="group" aria-label="Categories">
      {([null, ...Object.keys(categories)] as ExploreFilters["category"][]).map(key =>
        <button type="button" key={key ?? "all"} aria-pressed={filters.category === key}
          onClick={event => filter(event.currentTarget.form!, key)}>
          {filters.category === key && <Check size={15} strokeWidth={2.8} aria-hidden="true" />}
          {key ? categories[key] : "All"}
        </button>)}
    </div>
    <div className={styles.search}>
      <Search size={18} aria-hidden="true" />
      <input type="search" name="q" maxLength={100} defaultValue={filters.q} aria-label="Search apps or publishers" placeholder="Search betas" />
      {filters.q && <button type="button" aria-label="Clear search" onClick={event => filter(event.currentTarget.form!, filters.category, true)}>
        <X size={17} aria-hidden="true" />
      </button>}
      <button type="submit" aria-label="Search"><ArrowRight size={18} aria-hidden="true" /></button>
    </div>
    <div id="beta-access" className={styles.access}>
      <SlidersHorizontal size={17} aria-hidden="true" />
      <select aria-label="Access requirements" name="access" defaultValue={filters.access ?? ""} onChange={event => filter(event.currentTarget.form!)}>
        <option value="">All access types</option>
        {Object.entries(audiences).map(([key, name]) => <option value={key} key={key}>{name}</option>)}
      </select>
      <ChevronDown size={16} aria-hidden="true" />
    </div>
    {filters.category && <input type="hidden" name="category" value={filters.category} />}
    <span role="status" className="sr-only">{pending ? "Updating betas" : ""}</span>
  </form>;
}
