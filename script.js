(() => {
  "use strict";

  const SIZE = 4;
  const BEST_KEY = "infinityMerge.best";
  const MERGE_ANIM_MS = 130;
  const SPAWN_DELAY_MS = 90;

  const boardEl = document.getElementById("board");
  const gridBgEl = document.getElementById("grid-bg");
  const tilesEl = document.getElementById("tiles");
  const scoreEl = document.getElementById("score");
  const bestEl = document.getElementById("best");
  const overlayEl = document.getElementById("overlay");
  const overlayTitleEl = document.getElementById("overlay-title");
  const overlaySubEl = document.getElementById("overlay-sub");
  const overlayBtnEl = document.getElementById("overlay-btn");
  const newBtnEl = document.getElementById("new-btn");
  const undoBtnEl = document.getElementById("undo-btn");
  const milestoneEl = document.getElementById("milestone");

  /** @type {(null|{id:number,value:number,r:number,c:number,merged:boolean})[][]} */
  let cells;
  let nextId = 1;
  let score = 0;
  let best = Number(localStorage.getItem(BEST_KEY)) || 0;
  let history = null; // { values: number[][], score } for single-level undo
  let gameOver = false;
  let layout = null; // [r][c] -> {x,y,size} in px, relative to tiles container
  const tileElements = new Map(); // id -> HTMLElement
  const shownMilestones = new Set();

  // ---------- grid background cells ----------
  for (let i = 0; i < SIZE * SIZE; i++) {
    const c = document.createElement("div");
    c.className = "cell";
    gridBgEl.appendChild(c);
  }

  function emptyGrid() {
    return Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  }

  function valuesOf(grid) {
    return grid.map((row) => row.map((t) => (t ? t.value : null)));
  }

  function emptyCellCoords() {
    const out = [];
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        if (!cells[r][c]) out.push({ r, c });
      }
    }
    return out;
  }

  function addRandomTile() {
    const empties = emptyCellCoords();
    if (!empties.length) return null;
    const { r, c } = empties[Math.floor(Math.random() * empties.length)];
    const value = Math.random() < 0.9 ? 2 : 4;
    const tile = { id: nextId++, value, r, c, merged: false, isNew: true };
    cells[r][c] = tile;
    return tile;
  }

  // ---------- layout measurement ----------
  function computeLayout() {
    const containerRect = tilesEl.getBoundingClientRect();
    if (containerRect.width === 0) return;
    const cellEls = gridBgEl.children;
    const next = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const el = cellEls[r * SIZE + c];
        const rect = el.getBoundingClientRect();
        next[r][c] = {
          x: rect.left - containerRect.left,
          y: rect.top - containerRect.top,
          size: rect.width,
        };
      }
    }
    layout = next;
    repositionAll(false);
  }

  function repositionAll(animate) {
    if (!layout) return;
    tileElements.forEach((el, id) => {
      const tile = findTileById(id);
      if (!tile) return;
      applyPosition(el, tile.r, tile.c, animate);
    });
  }

  function findTileById(id) {
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        if (cells[r][c] && cells[r][c].id === id) return cells[r][c];
      }
    }
    return null;
  }

  function applyPosition(el, r, c, animate) {
    const cell = layout[r][c];
    if (!animate) {
      const prevTransition = el.style.transition;
      el.style.transition = "none";
      el.style.width = cell.size + "px";
      el.style.height = cell.size + "px";
      el.style.fontSize = Math.round(cell.size * 0.42) + "px";
      el.style.transform = `translate(${cell.x}px, ${cell.y}px)`;
      // eslint-disable-next-line no-unused-expressions
      el.offsetHeight;
      el.style.transition = prevTransition;
    } else {
      el.style.width = cell.size + "px";
      el.style.height = cell.size + "px";
      el.style.fontSize = Math.round(cell.size * 0.42) + "px";
      el.style.transform = `translate(${cell.x}px, ${cell.y}px)`;
    }
  }

  // ---------- rendering ----------
  function createTileElement(tile) {
    const el = document.createElement("div");
    el.className = "tile";
    el.dataset.value = String(tile.value);
    if (tile.value >= 8192) el.dataset.hi = "true";
    el.textContent = tile.value;
    tilesEl.appendChild(el);
    tileElements.set(tile.id, el);
    applyPosition(el, tile.r, tile.c, false);
    if (tile.isNew) {
      requestAnimationFrame(() => {
        el.classList.add("spawning");
        el.addEventListener("animationend", () => el.classList.remove("spawning"), { once: true });
      });
    }
    return el;
  }

  function fullRender() {
    tilesEl.innerHTML = "";
    tileElements.clear();
    computeLayout();
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const tile = cells[r][c];
        if (tile) createTileElement(tile);
      }
    }
    updateScoreUI();
  }

  function updateScoreUI() {
    scoreEl.textContent = score;
    bestEl.textContent = best;
  }

  // ---------- move algorithm ----------
  const VECTORS = {
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
  };

  function buildTraversal(vector) {
    const rows = [0, 1, 2, 3];
    const cols = [0, 1, 2, 3];
    if (vector.y === 1) rows.reverse();
    if (vector.x === 1) cols.reverse();
    return { rows, cols };
  }

  function withinBounds(r, c) {
    return r >= 0 && r < SIZE && c >= 0 && c < SIZE;
  }

  function findFarthestPosition(r, c, vector) {
    let prevR = r;
    let prevC = c;
    let nextR = r + vector.y;
    let nextC = c + vector.x;
    while (withinBounds(nextR, nextC) && !cells[nextR][nextC]) {
      prevR = nextR;
      prevC = nextC;
      nextR += vector.y;
      nextC += vector.x;
    }
    return {
      farthest: { r: prevR, c: prevC },
      next: withinBounds(nextR, nextC) ? { r: nextR, c: nextC } : null,
    };
  }

  let isBusy = false;

  function move(direction) {
    if (gameOver || isBusy) return;
    const vector = VECTORS[direction];
    const traversal = buildTraversal(vector);
    const beforeValues = valuesOf(cells);
    const beforeScore = score;

    let moved = false;
    let gained = 0;
    let maxMerged = 0;
    const removals = []; // { id, targetR, targetC }

    traversal.rows.forEach((r) => {
      traversal.cols.forEach((c) => {
        const tile = cells[r][c];
        if (!tile) return;

        const { farthest, next } = findFarthestPosition(r, c, vector);
        const nextTile = next ? cells[next.r][next.c] : null;

        if (nextTile && !nextTile.merged && nextTile.value === tile.value) {
          // merge `tile` into `nextTile`'s cell; reuse nextTile's DOM identity
          removals.push({ id: tile.id, targetR: next.r, targetC: next.c });
          cells[r][c] = null;
          nextTile.value *= 2;
          nextTile.merged = true;
          gained += nextTile.value;
          maxMerged = Math.max(maxMerged, nextTile.value);
          moved = true;
        } else if (farthest.r !== r || farthest.c !== c) {
          cells[farthest.r][farthest.c] = tile;
          cells[r][c] = null;
          tile.r = farthest.r;
          tile.c = farthest.c;
          moved = true;
        }
      });
    });

    if (!moved) return;
    isBusy = true;

    // slide the consumed tiles into their merge target, then remove them
    removals.forEach(({ id, targetR, targetC }) => {
      const el = tileElements.get(id);
      if (el) applyPosition(el, targetR, targetC, true);
    });

    // slide surviving (non-merged-away) tiles to their new cell
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const tile = cells[r][c];
        if (!tile) continue;
        const el = tileElements.get(tile.id);
        if (el) applyPosition(el, tile.r, tile.c, true);
      }
    }

    score += gained;
    if (score > best) {
      best = score;
      localStorage.setItem(BEST_KEY, String(best));
    }
    history = { values: beforeValues, score: beforeScore };
    undoBtnEl.disabled = false;

    window.setTimeout(() => {
      removals.forEach(({ id }) => {
        const el = tileElements.get(id);
        if (el) el.remove();
        tileElements.delete(id);
      });

      // reposition/bump survivors
      for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
          const tile = cells[r][c];
          if (!tile) continue;
          const el = tileElements.get(tile.id);
          if (!el) continue;
          if (tile.merged) {
            el.dataset.value = String(tile.value);
            el.dataset.hi = tile.value >= 8192 ? "true" : "false";
            el.textContent = tile.value;
            el.classList.add("merged");
            el.addEventListener("animationend", () => el.classList.remove("merged"), { once: true });
            tile.merged = false;
          }
        }
      }

      window.setTimeout(() => {
        const spawned = addRandomTile();
        if (spawned) createTileElement(spawned);
        updateScoreUI();
        if (maxMerged >= 128 && !shownMilestones.has(maxMerged)) {
          shownMilestones.add(maxMerged);
          showMilestone(maxMerged);
        }
        if (navigator.vibrate && gained > 0) navigator.vibrate(10);
        checkGameOver();
        isBusy = false;
      }, SPAWN_DELAY_MS);
    }, MERGE_ANIM_MS);
  }

  function showMilestone(value) {
    milestoneEl.textContent = `${value} tak pahunch gaye! 🚀`;
    milestoneEl.classList.add("show");
    milestoneEl.classList.remove("hidden");
    window.setTimeout(() => {
      milestoneEl.classList.remove("show");
    }, 1500);
  }

  function checkGameOver() {
    if (emptyCellCoords().length > 0) return;
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const v = cells[r][c].value;
        if (c + 1 < SIZE && cells[r][c + 1].value === v) return;
        if (r + 1 < SIZE && cells[r + 1][c].value === v) return;
      }
    }
    gameOver = true;
    overlayTitleEl.textContent = "Game Over";
    overlaySubEl.textContent = `Final score: ${score}. Board bhar gaya, koi move nahi bacha.`;
    overlayBtnEl.textContent = "Phir Se Khelo";
    overlayEl.classList.remove("hidden");
  }

  // ---------- game lifecycle ----------
  function newGame() {
    cells = emptyGrid();
    score = 0;
    gameOver = false;
    isBusy = false;
    history = null;
    shownMilestones.clear();
    undoBtnEl.disabled = true;
    overlayEl.classList.add("hidden");
    addRandomTile();
    addRandomTile();
    fullRender();
  }

  function undo() {
    if (!history) return;
    isBusy = false;
    const { values, score: prevScore } = history;
    cells = emptyGrid();
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        if (values[r][c] != null) {
          cells[r][c] = { id: nextId++, value: values[r][c], r, c, merged: false, isNew: false };
        }
      }
    }
    score = prevScore;
    gameOver = false;
    overlayEl.classList.add("hidden");
    history = null;
    undoBtnEl.disabled = true;
    fullRender();
  }

  // ---------- input: keyboard ----------
  const KEY_MAP = {
    ArrowUp: "up",
    ArrowDown: "down",
    ArrowLeft: "left",
    ArrowRight: "right",
    w: "up",
    s: "down",
    a: "left",
    d: "right",
  };

  window.addEventListener("keydown", (e) => {
    const dir = KEY_MAP[e.key];
    if (!dir) return;
    e.preventDefault();
    move(dir);
  });

  // ---------- input: touch swipe ----------
  let touchStartX = 0;
  let touchStartY = 0;
  let touchActive = false;
  const SWIPE_THRESHOLD = 24;

  boardEl.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      touchActive = true;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    },
    { passive: true }
  );

  boardEl.addEventListener(
    "touchmove",
    (e) => {
      if (touchActive) e.preventDefault();
    },
    { passive: false }
  );

  boardEl.addEventListener(
    "touchend",
    (e) => {
      if (!touchActive) return;
      touchActive = false;
      const touch = e.changedTouches[0];
      const dx = touch.clientX - touchStartX;
      const dy = touch.clientY - touchStartY;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        move(dx > 0 ? "right" : "left");
      } else {
        move(dy > 0 ? "down" : "up");
      }
    },
    { passive: true }
  );

  // ---------- buttons ----------
  newBtnEl.addEventListener("click", newGame);
  overlayBtnEl.addEventListener("click", newGame);
  undoBtnEl.addEventListener("click", undo);

  // ---------- resize ----------
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(computeLayout, 100);
  });
  window.addEventListener("orientationchange", () => {
    window.setTimeout(computeLayout, 200);
  });

  // ---------- boot ----------
  bestEl.textContent = best;
  newGame();
})();
