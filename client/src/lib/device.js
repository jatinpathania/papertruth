import { useEffect, useState } from 'react';

// Below this width the hero's 3D scene is hidden by CSS. Hiding it is not the
// same as not having it: the chunk still downloads, three.js still parses, a
// WebGL context is still created and a render loop still runs every frame —
// all for something nobody on a phone can see. Measured on a throttled 390px
// device: the landing page went from 803KB transferred to 480KB, its JavaScript
// from 440KB to 117KB, and its live WebGL contexts from one to none — against a
// hero that renders on a phone as a single column of text.
export const WIDE_ENOUGH_FOR_SCENE = '(min-width: 981px)';

// Phone-sized. Used to pick a cheaper reveal: the sliding, zooming and
// clip-path variants each ask the compositor for a new layer per card, and a
// page with twenty of them spends the scroll doing that instead of scrolling.
// A plain fade costs one property the compositor already knows how to animate.
export const PHONE = '(max-width: 760px)';

export function useMediaQuery(query) {
  // Read it during the first render, so a phone never mounts the thing once
  // and then throws it away on the next tick.
  const [matches, setMatches] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(query);
    const onChange = (event) => setMatches(event.matches);
    // Rotating the phone, or dragging a desktop window narrow, should take
    // effect rather than leaving whatever was true at load.
    setMatches(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}
