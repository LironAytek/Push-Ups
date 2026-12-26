# Shared code style

Push-Up Counter and Daily Learn use the same code structure and naming style, so moving between the projects feels familiar.

## JavaScript structure

Each main `script.js` is organized into lettered sections:

1. **A. CONFIG** — fixed settings and fixed data.
2. **STATE & ELEMENT LOOKUPS** — the app state and cached DOM elements.
3. **Small helpers** — storage, dates, formatting and other shared utilities.
4. **Domain logic** — the feature-specific work of the project.
5. **UI rendering** — functions that update what the user sees.
6. **Buttons** — event handlers named with an `on...` prefix.
7. **Start-up** — an `init()` function called on `DOMContentLoaded`.

## Naming

- Fixed global data and settings use `UPPER_SNAKE_CASE` with `const`: `CONFIG`, `PLANS`, `CATEGORIES`, `TOPIC_POOLS`, `I18N`.
- The single app-state object is `const STATE = { ... }`. Its properties may change, but the object itself is never replaced.
- Cached DOM elements live in `const ELEMENTS = {}` and are filled by `findElements()`.
- Local `const` and `let` variables use `camelCase`: `currentLesson`, `savedState`, `doneThisWeek`.
- Functions use `camelCase`: `findElements()`, `renderLesson()`, `updateCounterUI()`.
- Event handlers start with `on`: `onSelectPlan()`, `onToggleLanguage()`, `onAnswerQuiz()`.
- Use `const` by default. Use `let` only when the variable itself is reassigned.

```js
const CONFIG = {
  FETCH_TIMEOUT_MS: 9000
};

const STATE = {
  category: 'today',
  currentLesson: null
};

const ELEMENTS = {};

function findElements() {
  ELEMENTS.title = document.getElementById('js-title');
}
```

## HTML and CSS

- IDs used by JavaScript start with `js-`: `js-title`, `js-start`, `js-categories`.
- Classes use `kebab-case`: `app-header`, `lesson-card`, `plan-grid`.
- State classes start with `is-`: `is-hidden`, `is-selected`, `is-done`.
- Shared theme values are CSS variables: `--color-bg`, `--color-surface`, `--color-accent`, `--radius`, `--gap`.
- JavaScript strings use single quotes and statements end with semicolons.
