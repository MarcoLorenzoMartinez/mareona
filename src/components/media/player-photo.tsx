// Client: Gestiona la carga de la fotografía y el fallback visual automático
"use client";

import { useState } from "react";
import Image from "next/image";
import { PlayerAvatarFallback } from "./player-avatar-fallback";
import { isNextImageSupportedUrl } from "./image-optimization";
import { useOnlineStatus } from "@/lib/pwa/use-online-status";
import { areOfficialAssetsEnabled } from "@/lib/legal/official-assets";

interface PlayerPhotoProps {
  readonly photoUrl: string | null | undefined;
  readonly playerName: string;
  readonly shirtNumber?: number | null;
  readonly size?: "sm" | "md" | "lg" | "card" | "custom";
  readonly className?: string;
  readonly isDecorative?: boolean;
  readonly teamColor?: string;
  readonly priority?: boolean;
}

const SIZE_CLASSES = {
  sm: "h-10 w-10",
  md: "h-16 w-16",
  lg: "h-24 w-24",
  card: "h-52 sm:h-60 w-full",
  custom: "",
} as const;

const IMAGE_DIMENSIONS = {
  sm: 40,
  md: 64,
  lg: 96,
  card: 240,
  custom: 160,
} as const;

/**
 * Standard player photo component conforming to AGENTS.md rule 3 and LEGAL-ASSETS.md.
 * Displays official player cutout photography with a graceful athletic bust silhouette
 * fallback if the image file is not found in public/images/players/ or fails to load.
 *
 * @param photoUrl Local or remote URL of the player's photo.
 * @param playerName Full display name of the footballer.
 * @param shirtNumber Optional jersey number.
 * @param size Dimension preset (sm, md, lg, card).
 * @param isDecorative When true (default alongside text), alt="" is applied.
 * @param teamColor Optional primary color for team-themed avatar fallback.
 */
export function PlayerPhoto({
  photoUrl,
  playerName,
  size = "card",
  className = "",
  isDecorative = true,
  teamColor = "#e2001a",
  priority = false,
}: PlayerPhotoProps) {
  const isOnline = useOnlineStatus();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const sizeClass = SIZE_CLASSES[size];

  // Global legal killswitch from docs/LEGAL-ASSETS.md
  const allowOfficialAssets = areOfficialAssetsEnabled();

  // Prevent browser broken image icon when offline by suppressing remote un-cached photos
  const isRemote = Boolean(photoUrl?.startsWith("http"));
  const isOfflineRemote = !isOnline && isRemote;
  const hasError = Boolean(photoUrl && failedUrl === photoUrl);
  const showImage = Boolean(photoUrl && allowOfficialAssets && !hasError && !isOfflineRemote);

  if (!showImage) {
    if (size === "card") {
      return (
        <div
          aria-hidden={isDecorative ? "true" : undefined}
          aria-label={!isDecorative ? playerName : undefined}
          className={`flex shrink-0 items-end justify-center overflow-hidden select-none ${sizeClass} ${className}`}
        >
          {/* Minimalist athletic bust silhouette matching card cutout proportions without obscuring the dorsal */}
          <svg
            viewBox="0 0 120 140"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className="h-[92%] w-auto max-w-full text-[var(--primary)] opacity-20"
            aria-hidden="true"
          >
            <ellipse cx="60" cy="30" rx="17" ry="20" fill="currentColor" />
            <path
              d="M51 47c0 6-1 9-5 11-5 3-24 7-31 16-4 6-5 14-5 24v42h100V98c0-10-1-18-5-24-7-9-26-13-31-16-4-2-5-5-5-11H51z"
              fill="currentColor"
            />
          </svg>
        </div>
      );
    }

    return (
      <div
        aria-hidden={isDecorative ? "true" : undefined}
        aria-label={!isDecorative ? playerName : undefined}
        className={`flex shrink-0 items-center justify-center overflow-hidden select-none ${sizeClass} ${className}`}
      >
        <PlayerAvatarFallback teamColor={teamColor} />
      </div>
    );
  }

  const defaultFit = size === "card" ? "object-contain object-bottom" : "object-cover object-top";
  const resolvedSrc = photoUrl ?? "";
  const px = IMAGE_DIMENSIONS[size];

  if (isNextImageSupportedUrl(resolvedSrc)) {
    return (
      <Image
        src={resolvedSrc}
        alt={isDecorative ? "" : playerName}
        width={px}
        height={px}
        sizes={size === "card" ? "(max-width: 640px) 180px, 240px" : `${px}px`}
        priority={priority}
        loading={priority ? "eager" : "lazy"}
        onError={() => setFailedUrl(resolvedSrc)}
        className={`shrink-0 ${defaultFit} ${sizeClass} ${className}`}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={resolvedSrc}
      alt={isDecorative ? "" : playerName}
      width={px}
      height={px}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(resolvedSrc)}
      className={`shrink-0 ${defaultFit} ${sizeClass} ${className}`}
    />
  );
}
