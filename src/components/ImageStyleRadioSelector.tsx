'use client';

import React, { useMemo, useState } from 'react';
import {
  IMAGE_STYLE_CATEGORIES,
  IMAGE_STYLE_OPTIONS,
  type ImageStyleCategoryId,
} from '@/types/storyboard';

interface Props {
  value?: string;
  selectedStyleId?: string;
  onChange: (styleId: string) => void;
  compact?: boolean;
}

export function ImageStyleRadioSelector({
  value,
  selectedStyleId,
  onChange,
  compact = false,
}: Props) {
  const currentStyleId = selectedStyleId ?? value ?? IMAGE_STYLE_OPTIONS[0].id;

  const selectedOption = useMemo(
    () =>
      IMAGE_STYLE_OPTIONS.find((opt) => opt.id === currentStyleId) ??
      IMAGE_STYLE_OPTIONS[0],
    [currentStyleId],
  );

  const [activeCategory, setActiveCategory] = useState<ImageStyleCategoryId>(
    selectedOption.category,
  );
  const [open, setOpen] = useState(false);

  const filteredOptions = useMemo(
    () => IMAGE_STYLE_OPTIONS.filter((opt) => opt.category === activeCategory),
    [activeCategory],
  );

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400">화풍(단일 선택):</span>
          <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">
            {selectedOption.name}
          </span>
          <span className="hidden text-slate-500 sm:inline">
            {selectedOption.description}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-emerald-500/60 hover:text-emerald-300"
        >
          {open ? '스타일 팔레트 닫기' : `${IMAGE_STYLE_OPTIONS.length}종 스타일 선택`}
        </button>
      </div>

      {open && (
        <div className="mt-3 space-y-3 border-t border-slate-800/80 pt-3">
          <div className="flex flex-wrap gap-1.5">
            {IMAGE_STYLE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  activeCategory === cat
                    ? 'bg-emerald-500 font-semibold text-slate-950'
                    : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div
            className={`grid gap-2 ${
              compact ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
            }`}
          >
            {filteredOptions.map((opt) => {
              const active = opt.id === selectedOption.id;
              return (
                <label
                  key={opt.id}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-xs transition ${
                    active
                      ? 'border-emerald-400 bg-emerald-500/10 text-emerald-100'
                      : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="storyboard-image-style"
                    checked={active}
                    onChange={() => {
                      onChange(opt.id);
                      setOpen(false);
                    }}
                    className="mt-0.5 accent-emerald-400"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-100">{opt.name}</div>
                    <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-400">
                      {opt.description}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
