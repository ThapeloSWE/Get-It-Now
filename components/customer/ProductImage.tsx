"use client";

import { useEffect, useState } from "react";
import { MARKETPLACE_CATEGORY_IMAGES } from "../../lib/constants.ts";

export function getSafeImageSource(value: string | null): string | null {
  if (!value) return null;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function ProductImage({ imageUrl, name, category, className = "" }: {
  imageUrl: string | null;
  name: string;
  category: string;
  className?: string;
}) {
  const source = getSafeImageSource(imageUrl);
  const normalizedCategory = category.trim().toLowerCase().replace(/[\s&-]+/g, "_");
  const categorySource = Object.entries(MARKETPLACE_CATEGORY_IMAGES)
    .find(([key]) => key === normalizedCategory)?.[1];
  const [failed, setFailed] = useState(!source);
  useEffect(() => setFailed(!source), [source]);

  if ((failed || !source) && categorySource) {
    return <img className={`product-image ${className}`} src={categorySource} alt={name} loading="lazy" />;
  }

  if (failed || !source) {
    return <div className={`product-image product-image-fallback ${className}`} role="img" aria-label={`${category} placeholder for ${name}`}>
      <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
        <path d="M14 24h36l4 30H10l4-30Zm8 0v-5a10 10 0 0 1 20 0v5" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M25 38h14" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      </svg>
      <span>{category}</span>
    </div>;
  }

  return <img
    className={`product-image ${className}`}
    src={source}
    alt={name}
    loading="lazy"
    onError={() => setFailed(true)}
  />;
}
