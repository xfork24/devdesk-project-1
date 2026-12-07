/*
 * 贪吃蛇游戏逻辑（task game-logic）
 *
 * 单文件交付：纯逻辑函数导出（Node 可直接 require 断言）+ 浏览器端 DOM 绑定。
 * 不依赖任何第三方库；无持久化、无网络请求、无难度选择（AC-7 简易版边界）。
 *
 * 纯逻辑接口（冻结设计「接口与数据」）：
 *   createGame(cols, rows)      -> 初始状态对象
 *   step(state, dir)            -> 按生效方向推进一格（吃食物/判负）；over 后不再改变状态
 *   queueDirection(state, key)  -> 方向键入队；返回 true 表示接受，拒绝 180° 反向与无效键
 *   placeFood(state)            -> 在随机空格生成食物（永不落在蛇身；棋盘占满判负结束）
 *   restart(state)              -> 完整复位为等价初始态
 *
 * DOM 契约（与 tab-integration 任务交接，节点可能尚未存在，全部防御式处理）：
 *   game-panel / game-score / game-canvas / game-start / game-over / game-help
 */
'use strict';

(function () {
  // ---- 常量参数（模块内固定，不提供难度选择） ----
  var COLS = 20;
  var ROWS = 20;
  var STEP_MS = 150;      // 固定移动节奏：150ms/步
  var SCORE_PER_FOOD = 1; // 每吃一个食物 +1 分
  var INIT_LEN = 3;       // 初始蛇 3 节

  var DIRS = {
    ArrowUp: { x: 0, y: -1 },
    ArrowDown: { x: 0, y: 1 },
    ArrowLeft: { x: -1, y: 0 },
    ArrowRight: { x: 1, y: 0 }
  };
  var OPPOSITE = {
    ArrowUp: 'ArrowDown',
    ArrowDown: 'ArrowUp',
    ArrowLeft: 'ArrowRight',
    ArrowRight: 'ArrowLeft'
  };
  var INIT_DIR = 'ArrowRight';

  function isDirKey(key) {
    return Object.prototype.hasOwnProperty.call(DIRS, key);
  }

  // ---- 纯逻辑：食物生成在随机空格，永不落在蛇身 ----
  function placeFood(state) {
    var total = state.cols * state.rows;
    var occupied = {};
    var i, c, x, y;
    for (i = 0; i < state.snake.length; i++) {
      c = state.snake[i];
      occupied[c.x + ',' + c.y] = true;
    }
    // 随机 rejection 采样；多次未命中时退化为枚举空格随机取一
    for (i = 0; i < total * 4; i++) {
      x = Math.floor(Math.random() * state.cols);
      y = Math.floor(Math.random() * state.rows);
      if (!occupied[x + ',' + y]) {
        state.food = { x: x, y: y };
        return state;
      }
    }
    var empties = [];
    for (y = 0; y < state.rows; y++) {
      for (x = 0; x < state.cols; x++) {
        if (!occupied[x + ',' + y]) empties.push({ x: x, y: y });
      }
    }
    if (empties.length === 0) {
      // 棋盘占满：判负结束（简易版按 over 处理）
      state.food = null;
      state.over = true;
      return state;
    }
    state.food = empties[Math.floor(Math.random() * empties.length)];
    return state;
  }

  // ---- 纯逻辑：初始态（20×20、3 节中部朝右、食物不在蛇身） ----
  function createGame(cols, rows) {
    var midX = Math.floor(cols / 2);
    var midY = Math.floor(rows / 2);
    var snake = [];
    var i;
    for (i = 0; i < INIT_LEN; i++) {
      snake.push({ x: midX - i, y: midY }); // 头在前，朝右
    }
    var state = {
      cols: cols,
      rows: rows,
      snake: snake,
      food: null,
      score: 0,
      over: false,
      started: false,
      dir: INIT_DIR,   // 当前生效方向
      nextDir: null    // 方向缓冲：至多缓存一次未生效输入
    };
    placeFood(state);
    return state;
  }

  // ---- 纯逻辑：方向入队；拒绝 180° 反向（相对最近生效/已入队方向）与无效键 ----
  function queueDirection(state, key) {
    if (!isDirKey(key)) return false;
    if (state.over || !state.started) return false; // 未开始/已结束：无害空操作
    var last = state.nextDir || state.dir;
    if (key === OPPOSITE[last]) return false;       // 一步内掉头拒绝
    state.nextDir = key;
    return true;
  }

  // ---- 纯逻辑：按生效方向推进一格 ----
  function step(state, dir) {
    if (state.over) return state; // 冻结：判负后不再改变状态
    var effective = isDirKey(dir) ? dir : (state.nextDir || state.dir);
    if (!isDirKey(effective)) effective = state.dir;
    var v = DIRS[effective];
    var head = state.snake[0];
    var nx = head.x + v.x;
    var ny = head.y + v.y;

    state.dir = effective;
    state.nextDir = null;

    // 撞墙：立即判负（棋盘保留判负瞬间画面）
    if (nx < 0 || nx >= state.cols || ny < 0 || ny >= state.rows) {
      state.over = true;
      return state;
    }

    var eating = !!state.food && nx === state.food.x && ny === state.food.y;

    // 撞自身：头部将进入仍会被占据的身体格（不吃食物时尾节将移走，不纳入判定）
    var limit = eating ? state.snake.length : state.snake.length - 1;
    var i;
    for (i = 0; i < limit; i++) {
      if (state.snake[i].x === nx && state.snake[i].y === ny) {
        state.over = true;
        return state;
      }
    }

    state.snake.unshift({ x: nx, y: ny });
    if (eating) {
      state.score += SCORE_PER_FOOD;
      placeFood(state);
    } else {
      state.snake.pop();
    }
    return state;
  }

  // ---- 纯逻辑：完整复位为等价初始态 ----
  function restart(state) {
    var fresh = createGame(state.cols, state.rows);
    state.snake = fresh.snake;
    state.food = fresh.food;
    state.score = 0;
    state.over = false;
    state.started = false;
    state.dir = INIT_DIR;
    state.nextDir = null;
    return state;
  }

  // ---- Node 导出：仅五个纯逻辑函数（AC-7 收敛导出面） ----
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      createGame: createGame,
      step: step,
      queueDirection: queueDirection,
      placeFood: placeFood,
      restart: restart
    };
  }

  // ---- 浏览器 DOM 绑定（IIFE 单例；无 document 时到此为止） ----
  if (typeof document === 'undefined') return;
  var domRoot = typeof window !== 'undefined' ? window : globalThis;
  if (domRoot.__snakeGameDomBound) return; // 单例：重复执行不重复绑定
  domRoot.__snakeGameDomBound = true;

  var game = createGame(COLS, ROWS);
  var timer = null;

  function byId(id) {
    return document.getElementById(id);
  }

  function panelVisible() {
    var panel = byId('game-panel');
    return !!(panel && !panel.hidden);
  }

  function startLoop() {
    if (timer === null) timer = setInterval(tick, STEP_MS);
  }

  function stopLoop() {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  function tick() {
    // 面板隐藏即暂停：不推进、不判负、不计分；切回保持暂停，由按键或按钮恢复
    if (!panelVisible() || !game.started || game.over) return;
    step(game);
    syncDom();
    if (game.over) {
      stopLoop();
      showOver();
    }
  }

  // ---- 页内文案国际化（task snake-i18n）----
  // 双语文案表：key 集两语言一致（zh 为兜底）；缺失目标语言翻译时回退 zh 文案，
  // 永不显示键名/{score} 占位/空白；参数用 {score} 占位替换。
  var MESSAGES = {
    zh: {
      heading: '贪吃蛇',
      start: '开始',
      help: '使用方向键控制蛇移动，吃到食物得分；撞到墙壁或蛇身即结束。切换到其他标签页时游戏自动暂停。',
      over: '游戏结束，本局分数：{score}'
    },
    en: {
      heading: 'Snake',
      start: 'Start',
      help: 'Use the arrow keys to steer the snake; eating food scores a point; hitting a wall or the body ends the game. Switching to another tab pauses the game automatically.',
      over: 'Game over. Final score: {score}'
    }
  };

  // I1：语言单一事实来源是 window.welcomeTabs.language getter，不自存第二份语言状态；
  // welcomeTabs 缺失或语言值非法时回退 'zh'（与 SSR 初始文案一致），renderText 不抛错。
  function currentLanguage() {
    var app = typeof window !== 'undefined' ? window.welcomeTabs : null;
    var lang = app && app.language;
    return (lang === 'zh' || lang === 'en') ? lang : 'zh';
  }

  function t(key, params) {
    var lang = currentLanguage();
    var table = (MESSAGES[lang] && MESSAGES[lang][key] !== undefined) ? MESSAGES[lang] : MESSAGES.zh;
    var template = (table[key] !== undefined) ? table[key] : '';
    return String(template).replace(/\{(\w+)\}/g, function (_, name) {
      return params && params[name] !== undefined ? String(params[name]) : '';
    });
  }

  // 刷新游戏面板文本节点；game-over 仅在可见（结束态）时按当前语言重写，
  // 隐藏态（进行中/未开始）不触碰——I3：语言切换不改变游戏状态与得分数值。
  function renderText() {
    var heading = byId('game-heading');
    if (heading) heading.textContent = t('heading');
    var startBtn = byId('game-start');
    if (startBtn) startBtn.textContent = t('start');
    var help = byId('game-help');
    if (help) help.textContent = t('help');
    var over = byId('game-over');
    if (over && over.hidden === false) over.textContent = t('over', { score: game.score });
  }

  function showOver() {
    var over = byId('game-over');
    if (over) {
      over.hidden = false;
      over.textContent = t('over', { score: game.score });
    }
  }

  function draw() {
    var canvas = byId('game-canvas');
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    var cw = canvas.width / game.cols;
    var ch = canvas.height / game.rows;
    var i, c;
    ctx.fillStyle = '#141821';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (game.food) {
      ctx.fillStyle = '#e5484d';
      ctx.fillRect(game.food.x * cw + 1, game.food.y * ch + 1, cw - 2, ch - 2);
    }
    ctx.fillStyle = '#46c26a';
    for (i = 0; i < game.snake.length; i++) {
      c = game.snake[i];
      ctx.fillRect(c.x * cw + 1, c.y * ch + 1, cw - 2, ch - 2);
    }
  }

  function syncDom() {
    var score = byId('game-score');
    if (score) score.textContent = String(game.score); // 分数节点文本恒等于 state.score
    var startBtn = byId('game-start');
    if (startBtn) startBtn.disabled = game.started && !game.over; // 进行中不可用
    draw();
  }

  // 复位并立即开始新一局（game-start / game-over 两个入口同一行为）
  function beginRound() {
    restart(game);
    game.started = true;
    var over = byId('game-over');
    if (over) over.hidden = true;
    syncDom();
    if (panelVisible()) startLoop();
  }

  // 方向键：仅当 game-panel 未 hidden 时截获（preventDefault），否则透传给页面
  document.addEventListener('keydown', function (ev) {
    if (!panelVisible()) return;
    var key = ev && ev.key;
    if (!isDirKey(key)) return; // 非方向键透传（聊天输入等不受影响）
    ev.preventDefault();
    if (!game.started || game.over) return; // 空操作
    queueDirection(game, key);
  });

  // 开始/重开入口：事件委托，节点缺失或后加入均可用；单例绑定不重复
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t || t.id !== 'game-start' && t.id !== 'game-over') return;
    beginRound();
  });

  // 浏览器页面不可见时暂停循环，恢复可见且面板可见时继续（不产生隐藏期间计分/判负）
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      stopLoop();
    } else if (panelVisible() && game.started && !game.over) {
      startLoop();
    }
  });

  // 面板可能尚未渲染（与 tab-integration 并行）；首次同步当前状态即可
  syncDom();

  // 加入共享语言链（chat.js 同款 previousRender 包装；snake.js 位于链条末端）：
  // 每次语言切换先重渲染既有环节（tab 名/截图/聊天页文本），再刷新游戏面板文本。
  if (typeof window !== 'undefined' && window.welcomeTabs) {
    var previousRender = window.welcomeTabs.renderLanguage;
    window.welcomeTabs.renderLanguage = function () {
      if (previousRender) previousRender();
      renderText();
    };
  }
  // 首帧渲染：以当前语言覆盖 SSR 初始文案（幂等，zh 下与初始值一致）
  renderText();
})();
