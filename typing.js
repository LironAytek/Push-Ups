/* ==================================================================
   Typing effect
   ------------------------------------------------------------------
   Any heading with the class 'typing' is typed out letter by letter.
   To turn typing off for a heading, remove 'typing' from its class.
   ================================================================== */


/* ==================================================================
   A. CONFIG  -  change values here, no need to touch the rest
   ================================================================== */
const TYPING_CONFIG = {
  TYPE_SPEED_MS: 50 // pause between letters (smaller = faster)
};


/* ==================================================================
   B. START-UP
   ================================================================== */

// This script sits in the <head>, so this line runs right away.
// While 'is-typing' is on the page, each page's css keeps the content
// below the headings hidden, so it can appear after the typing.
document.documentElement.classList.add('is-typing');

// When the page is ready, type every heading marked with class 'typing'.
document.addEventListener('DOMContentLoaded', startTyping);

async function startTyping() {
  const headings = document.querySelectorAll('.typing');

  try {
    for (const heading of headings) {
      await typeText(heading);
    }
  } finally {
    // Always show the rest of the page, even if there was nothing to type.
    document.documentElement.classList.remove('is-typing');
  }
}


/* ==================================================================
   C. TYPE ONE HEADING
   ================================================================== */

function typeText(heading) {
  return new Promise(function (resolve) {
    const fullText = heading.textContent.trim();
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Screen readers read the full text, not the half-typed one.
    heading.setAttribute('aria-label', fullText);

    // Swap the plain text for: [the letters typed so far] [the blinking cursor]
    const typed = document.createElement('span');
    const caret = document.createElement('span');
    typed.setAttribute('aria-hidden', 'true');
    caret.setAttribute('aria-hidden', 'true');
    caret.className = 'caret';
    heading.textContent = '';
    heading.append(typed, caret);

    function finish() {
      heading.classList.remove('is-typing-now');
      heading.classList.add('is-done');
      setTimeout(resolve, 350);   // short pause before the next heading
    }

    // People who prefer less motion get the full text straight away.
    if (reduceMotion) {
      typed.textContent = fullText;
      finish();
      return;
    }

    heading.classList.add('is-typing-now');
    let letters = 0;

    const timer = setInterval(function () {
      letters = letters + 1;
      typed.textContent = fullText.slice(0, letters);

      if (letters >= fullText.length) {
        clearInterval(timer);
        finish();
      }
    }, TYPING_CONFIG.TYPE_SPEED_MS);
  });
}
