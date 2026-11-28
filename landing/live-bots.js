/* Anbot landing · live bot data and sprite helper.
   Model personas use the seven-frame paper-cut packs in assets/anbot/sprites.
   Preset bots reuse their open/closed 160px art and breathe through the same engine. */
(function () {
  'use strict'

  var MODELS = {
    gpt: {
      name: 'GPT', persona: '白龙 · 冷静的守望者', blend: .42,
      motion: { breath: .85, sway: .78, tempo: .8, blinkMin: 3.2, blinkMax: 5.4, eventGap: 14 },
      move: { name: '展翼', faceTrack: [
        { t: 0, face: 'open' }, { t: .08, face: 'p0' }, { t: .20, face: 'p1' }, { t: .32, face: 'p2' },
        { t: .44, face: 'p3' }, { t: .62, face: 'sig' }, { t: 1.34, face: 'p3' }, { t: 1.46, face: 'p2' },
        { t: 1.58, face: 'p1' }, { t: 1.70, face: 'p0' }, { t: 1.82, face: 'open' }], keyframes: [
        { t: 0, face: 'open' },
        { t: .25, lift: .020, lean: -.018, rot: -.014, squash: -.008, sx: .024 },
        { t: .50, lift: .040, lean: -.030, rot: -.026, squash: -.016, sx: .065, face: 'sig' },
        { t: .78, lift: .030, lean: -.010, rot: -.004, squash: -.006, sx: .042 },
        { t: 1.02, lift: .038, lean: -.024, rot: -.018, squash: -.012, sx: .055 },
        { t: 1.40, lift: .008, lean: .004, rot: .002, sx: .008 },
        { t: 1.75, lift: 0, lean: 0, rot: 0, squash: 0, face: 'open' },
        { t: 2.2, face: 'open' }] }
    },
    qwen: {
      name: 'Qwen', persona: '蓝扇 · 温柔的记录者', blend: .30,
      motion: { breath: 1, sway: 1.12, tempo: .9, blinkMin: 2.6, blinkMax: 4.4, eventGap: 12 },
      move: { name: '掩扇轻笑', faceTrack: [
        { t: 0, face: 'open' }, { t: .10, face: 'p0' }, { t: .22, face: 'p1' }, { t: .34, face: 'p2' },
        { t: .46, face: 'p3' }, { t: .64, face: 'sig' }, { t: 1.38, face: 'p3' }, { t: 1.50, face: 'p2' },
        { t: 1.62, face: 'p1' }, { t: 1.74, face: 'p0' }, { t: 1.86, face: 'open' }], keyframes: [
        { t: 0, face: 'open' },
        { t: .30, lean: .020, rot: .020, dy: .004 },
        { t: .55, lean: .026, rot: .060, dy: .010, squash: .006, face: 'sig' },
        { t: .85, lean: .018, rot: .020, dy: .002 },
        { t: 1.15, lean: .026, rot: .050, dy: .008 },
        { t: 1.55, lean: .012, rot: .012, dy: 0 },
        { t: 1.90, lean: 0, rot: 0, dy: 0, squash: 0, face: 'open' },
        { t: 2.4, face: 'open' }] }
    },
    kimi: {
      name: 'Kimi', persona: '月牙 · 调皮的夜行者', blend: .36,
      motion: { breath: .95, sway: 1.22, tempo: 1.18, blinkMin: 1.8, blinkMax: 3.2, eventGap: 9 },
      move: { name: '月牙眨眼', faceTrack: [
        { t: 0, face: 'open' }, { t: .08, face: 'p0' }, { t: .20, face: 'p1' }, { t: .32, face: 'p2' },
        { t: .40, face: 'p3' }, { t: .58, face: 'sig' }, { t: 1.14, face: 'p3' }, { t: 1.24, face: 'p2' },
        { t: 1.34, face: 'p1' }, { t: 1.44, face: 'p0' }, { t: 1.54, face: 'open' }], keyframes: [
        { t: 0, face: 'open' },
        { t: .36, rot: .070, lean: .012, lift: .010, dy: -.004, face: 'sig' },
        { t: .45, rot: .035, lean: .008, dy: .006 },
        { t: .68, rot: .070, lean: .010, dy: -.003 },
        { t: .95, rot: .030, lean: .006, dy: .002 },
        { t: 1.25, rot: .010, lean: 0, dy: 0, lift: 0, face: 'open' },
        { t: 1.55, rot: 0 },
        { t: 1.8, face: 'open' }] }
    },
    claude: {
      name: 'Claude', persona: '橙书 · 专注的阅读者', blend: .30,
      motion: { breath: .9, sway: .86, tempo: .95, blinkMin: 2.8, blinkMax: 4.8, eventGap: 13 },
      move: { name: '书中抬头', faceTrack: [
        { t: 0, face: 'open' }, { t: .10, face: 'p0' }, { t: .22, face: 'p1' }, { t: .34, face: 'p2' },
        { t: .46, face: 'p3' }, { t: .64, face: 'sig' }, { t: 1.40, face: 'p3' }, { t: 1.52, face: 'p2' },
        { t: 1.64, face: 'p1' }, { t: 1.76, face: 'p0' }, { t: 1.88, face: 'open' }], keyframes: [
        { t: 0, face: 'open' },
        { t: .28, lean: .035, dy: .020, rot: .010, squash: .010 },
        { t: .52, lean: .010, dy: -.004, lift: .014, squash: -.006, face: 'sig' },
        { t: .78, lean: .018, dy: .008, rot: .006 },
        { t: 1.00, lean: .014, dy: -.002, lift: .008 },
        { t: 1.22, lean: .020, dy: .010, rot: .006 },
        { t: 1.55, lean: .006, dy: 0, lift: 0, squash: 0 },
        { t: 1.85, lean: 0, rot: 0, face: 'open' },
        { t: 2.6, face: 'open' }] }
    },
    gemini: {
      name: 'Gemini', persona: '紫猫 · 好奇的探险家', blend: .28,
      motion: { breath: 1.24, sway: 1.18, tempo: 1.3, blinkMin: 1.6, blinkMax: 2.8, eventGap: 8 },
      move: { name: '猫爪探路', faceTrack: [
        { t: 0, face: 'open' }, { t: .10, face: 'p0' }, { t: .22, face: 'p1' }, { t: .34, face: 'p2' },
        { t: .46, face: 'p3' }, { t: .64, face: 'sig' }, { t: 1.30, face: 'p3' }, { t: 1.42, face: 'p2' },
        { t: 1.52, face: 'p1' }, { t: 1.62, face: 'p0' }, { t: 1.72, face: 'open' }], keyframes: [
        { t: 0, face: 'open' },
        { t: .28, dy: .018, ds: .020, lift: -.002, rot: -.012 },
        { t: .52, lift: .042, ds: -.030, rot: .018, lean: -.008, squash: -.020, sx: -.018, face: 'sig' },
        { t: .78, lift: .036, ds: -.012, dy: -.006, rot: .028 },
        { t: 1.05, lift: .012, dy: .010, rot: -.010 },
        { t: 1.35, lift: 0, dy: .004, rot: .006, ds: 0, squash: 0, sx: 0 },
        { t: 1.60, dy: 0, rot: 0, lean: 0, face: 'open' },
        { t: 2.2, face: 'open' }] }
    },
    glm: {
      name: 'GLM', persona: '黑猫 · 得体的管家', blend: .40,
      motion: { breath: .8, sway: .74, tempo: .76, blinkMin: 3.4, blinkMax: 5.2, eventGap: 15 },
      move: { name: '提裙礼', faceTrack: [
        { t: 0, face: 'open' }, { t: .12, face: 'p0' }, { t: .24, face: 'p1' }, { t: .42, face: 'p2' },
        { t: .54, face: 'p3' }, { t: .72, face: 'sig' }, { t: 1.48, face: 'p3' }, { t: 1.60, face: 'p2' },
        { t: 1.72, face: 'p1' }, { t: 1.82, face: 'p0' }, { t: 1.94, face: 'open' }], keyframes: [
        { t: 0, face: 'open' },
        { t: .35, dy: .040, lean: .022, rot: .012, ds: .006 },
        { t: .65, dy: .060, lean: .030, rot: .020, ds: .008, face: 'sig' },
        { t: 1.00, dy: .060, lean: .028, rot: .018, ds: .008 },
        { t: 1.30, dy: .035, lean: .020, rot: .010, ds: .006 },
        { t: 1.55, dy: .050, lean: .026, rot: .016, ds: .006 },
        { t: 1.95, dy: .015, lean: .008, rot: 0, ds: 0 },
        { t: 2.35, dy: 0, lean: 0, rot: 0, face: 'open' },
        { t: 2.8, face: 'open' }] }
    }
  }

  var PRESETS = ['headphone', 'glasses', 'scarf', 'nightcap', 'overalls', 'chef', 'wizard',
    'astro', 'detective', 'painter', 'gardener', 'barista', 'skater', 'raincoat']
  var MODEL_KEYS = Object.keys(MODELS)
  var GENERIC_MOVE = {
    name: '点头示意',
    faceTrack: [
      { t: 0, face: 'open' }, { t: .12, face: 'closed' }, { t: .22, face: 'open' },
      { t: .38, face: 'closed' }, { t: .48, face: 'open' }
    ],
    keyframes: [
      { t: 0, face: 'open' },
      { t: .18, dy: .012, lean: .006, squash: .004 },
      { t: .34, dy: -.006, lean: -.004, squash: -.002 },
      { t: .54, dy: .010, lean: .004, squash: .003 },
      { t: .76, dy: 0, lean: 0, squash: 0, face: 'open' },
      { t: 1.05, face: 'open' }
    ]
  }

  function keyOf(src) {
    var base = String(src || '').split('/').pop().replace(/\.(webp|png|jpg|jpeg)$/i, '')
    return base.replace(/-(\d+|closed-\d+)$/i, '').replace(/-mascot$/i, '')
  }

  function spritesFor(key, kind) {
    if (key === 'anbot') return null
    if (MODELS[key]) {
      return {
        open: 'assets/anbot/sprites/' + key + '/open.webp',
        closed: 'assets/anbot/sprites/' + key + '/closed.webp',
        p0: 'assets/anbot/sprites/' + key + '/p0.webp',
        p1: 'assets/anbot/sprites/' + key + '/p1.webp',
        p2: 'assets/anbot/sprites/' + key + '/p2.webp',
        p3: 'assets/anbot/sprites/' + key + '/p3.webp',
        sig: 'assets/anbot/sprites/' + key + '/sig.webp'
      }
    }
    if (PRESETS.indexOf(key) >= 0) {
      var big = kind === 'stage'
      return big ? {
        open: 'assets/anbot/presets-512/' + key + '-512.webp',
        closed: 'assets/anbot/presets-512/' + key + '-closed-512.webp'
      } : {
        open: 'assets/anbot/' + key + '-160.webp',
        closed: 'assets/anbot/' + key + '-closed-160.webp'
      }
    }
    return null
  }

  function make(canvas, key, kind, options) {
    var persona = MODELS[key]
    var spriteKind = options && options.stage ? 'stage' : kind
    var next = {
      state: 'idle',
      crop: kind === 'bot' ? 'head' : 'full',
      zoom: kind === 'bot' ? 1.18 : 1,
      sprites: spritesFor(key, spriteKind) || undefined,
      interactive: false,
      label: (persona ? persona.name : key) + '，纸雕形象'
    }
    if (persona) {
      next.motion = persona.motion
      next.moves = { sig: persona.move }
      next.blendDur = persona.blend
      next.blendBack = .24
    } else if (PRESETS.indexOf(key) >= 0) {
      next.moves = { sig: GENERIC_MOVE }
      next.blendDur = .35
      next.blendBack = .22
    }
    if (options) {
      for (var k in options) if (Object.prototype.hasOwnProperty.call(options, k)) next[k] = options[k]
    }
    return new AnbotAvatar(canvas, next)
  }

  window.AnbotLive = {
    models: MODELS,
    presets: PRESETS,
    keyOf: keyOf,
    spritesFor: spritesFor,
    make: make,
    signature: function (key) { return MODELS[key] ? MODELS[key].move.name : (PRESETS.indexOf(key) >= 0 ? GENERIC_MOVE.name : '') }
  }
})()
