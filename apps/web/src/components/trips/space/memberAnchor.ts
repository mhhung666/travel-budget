// The title receives keyboard focus, but the enclosing section owns the
// sticky-header offset. Repeated navigation to the same URL may not scroll.
export function focusTripMembers() {
  const section = document.getElementById('members');
  if (!section) return;
  section.querySelector('h3')?.focus({ preventScroll: true });
  section.scrollIntoView?.({ block: 'start', behavior: 'instant' });
}
