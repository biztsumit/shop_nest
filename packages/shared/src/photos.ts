import { z } from "zod";

// Photos per colour: a product photo can be tagged with one of the product's colours ("Navy").
// Untagged photos fit every colour (a close-up of the fabric, the size label).

// The variant option that holds the colour
export const colourOf = (options: Record<string, string>): string | null => options.colour ?? options.color ?? null;

// A photo's colour tag: null = every colour
export const photoColourSchema = z.string().trim().min(1).max(50).nullable();

type Photo = { colour?: string | null };

// The gallery for a picked colour: that colour's photos first, then the untagged ones. A colour
// without photos of its own (or no colour picked) shows the untagged ones, or all of them if every
// photo is tagged, so the gallery is never empty while the product has photos.
export function photosFor<T extends Photo>(photos: T[], colour: string | null): T[] {
  const untagged = photos.filter((p) => !p.colour);
  const own = colour ? photos.filter((p) => p.colour === colour) : [];
  if (own.length > 0) return [...own, ...untagged];
  return untagged.length > 0 ? untagged : photos;
}

// The one photo for a cart line or an order item: the bought colour's first, else the main one
export function photoFor<T extends Photo>(photos: T[], options: Record<string, string>): T | null {
  return photosFor(photos, colourOf(options))[0] ?? null;
}
