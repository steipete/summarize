export function hasResolvedSlidesPayload(
  payload: { slides: Array<{ imageUrl?: string | null }> } | null | undefined,
): boolean {
  return payload?.slides.some((slide) => Boolean(slide.imageUrl?.trim())) ?? false;
}
