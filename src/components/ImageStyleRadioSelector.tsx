'use client';

import React, { useMemo, useState } from 'react';
import {
  IMAGE_STYLE_CATEGORIES,
  IMAGE_STYLE_OPTIONS,
  type ImageStyleCategoryId,
} from '@/types/storyboard';

interface Props {
  selectedStyleId: string;
  onChange: (styleId: string) => void;
}

export function ImageStyleRadioSelector({ selectedStyleId, onChange }: Props) {
  const selectedOption = useMemo(
    () => IMAGE_STYLE_OPTIONS.find((o) => o.id === selectedStyleId) ?? IMAGE_STYLE_OPTIONS[11],
    [selectedStyleId],
  );

  const [activeCategory, setActiveCategory] = useState<ImageStyleCategoryId>(
    selectedOption.category,
  );
  const [expanded, setExpanded] = useState<boolean>(false);

  const items = useMemo(
    () => IMAGE_STYLE_OPTIONS.filter((o) => o.category === activeCategory),
    [activeCategory],
  );

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-400">화풍(단일 선택):</span>
          <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">
            {selectedOption.name}
          </span>
          <span className="hidden text-slate-500 sm:inline">{selectedOption.description}</span>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-bold text-slate-950 shadow-sm transition hover:bg-emerald-400"
        >
          {expanded ? '스타일 목록 접기' : '28종 스타일 선택'}
        </button>
      </div>

      {expanded && (
        <div className="mt-3 space-y-2.5 border-t border-slate-800 pt-3">
          <div className="flex flex-wrap gap-1.5">
            {IMAGE_STYLE_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  activeCategory === cat.id
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((opt) => {
              const checked = selectedStyleId === opt.id;
              return (
                <label
                  key={opt.id}
                  className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-xs transition ${
                    checked
                      ? 'border-emerald-500 bg-emerald-500/10 text-white'
                      : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="webtoonImageStyle"
                    value={opt.id}
                    checked={checked}
                    onChange={() => onChange(opt.id)}
                    className="mt-0.5 accent-emerald-400"
                  />
                  <span>
                    <span className="block font-semibold">{opt.labelKo}</span>
                    <span className="block text-[11px] text-slate-400">{opt.hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
