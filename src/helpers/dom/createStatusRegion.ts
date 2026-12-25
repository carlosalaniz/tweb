/** A polite live region a screen reader reads out and nobody sees; the caller mounts it and sets its text */
export default function createStatusRegion() {
  const region = document.createElement('span');
  region.classList.add('sr-only');
  region.setAttribute('role', 'status');
  return region;
}
