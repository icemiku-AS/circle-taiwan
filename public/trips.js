// The trips a player can start with: the settings a form begins with and the one-tap trips of both games.
import { BLITZ, BLITZ_PENALTY, COUNTY_TOUR, SURVIVAL, SURVIVAL_LIVES, SWEEP } from '../shared/rules.js';

export const defaultSettings = {
  play: 'circle',
  challenge: 'county',
  scope: 'mainland',
  county: '',
  town: '',
  pool: 'popular',
  count: 5,
  seconds: null,
  capacity: 5,
  difficulty: 'easy',
  speedBonus: false
};

export const countLabel = n => n === SURVIVAL ? '生存' : `${n} 題`;

// 看形狀猜地名 is a game of its own (shape-page.js) and needs no settings; both ways to play offer it.
const SHAPES = { id: 'shapes', title: '看形狀猜地名', note: '四選一' };

export const PRESETS = [
  {
    id: 'nostalgia',
    title: '畢旅回憶殺',
    note: '景點 5 題',
    settings: { challenge: 'landmark', scope: 'mainland', pool: 'trip', difficulty: 'easy', count: 5 }
  },
  {
    id: 'tour',
    title: '環島 19 縣市',
    note: '比總時間',
    settings: { challenge: 'county', difficulty: 'easy', count: COUNTY_TOUR }
  },
  {
    id: 'survival',
    title: '景點生存戰',
    note: `失誤 ${SURVIVAL_LIVES} 次出局`,
    settings: { challenge: 'landmark', scope: 'mainland', pool: 'popular', difficulty: 'easy', count: SURVIVAL }
  },
  {
    id: 'blind',
    title: '地獄盲猜',
    note: '高手模式',
    settings: { challenge: 'town', scope: 'mainland', difficulty: 'hard', count: 5 }
  },
  SHAPES
];

// Tap games have their own one-tap trips; 'random' draws a county with enough towns to be worth sweeping.
export const TAP_PRESETS = [
  {
    id: 'tap-tour',
    title: '點名 19 縣市',
    note: '比總時間',
    settings: { play: 'tap', challenge: 'county', difficulty: 'easy', count: COUNTY_TOUR }
  },
  {
    id: 'tap-sweep',
    title: '一縣制霸',
    note: '點完整個縣市',
    settings: { play: 'tap', challenge: 'town', scope: 'county', county: 'random', difficulty: 'easy', count: SWEEP }
  },
  {
    id: 'tap-spots',
    title: '景點在哪裡',
    note: '越近越高分',
    settings: { play: 'tap', challenge: 'landmark', scope: 'mainland', pool: 'popular', difficulty: 'easy', count: 5 }
  },
  {
    id: 'tap-survival',
    title: '鄉鎮生存戰',
    note: `失誤 ${SURVIVAL_LIVES} 次出局`,
    settings: { play: 'tap', challenge: 'town', scope: 'mainland', difficulty: 'easy', count: SURVIVAL }
  },
  {
    id: 'tap-blitz',
    title: `${BLITZ} 秒閃電戰`,
    note: `點錯扣 ${BLITZ_PENALTY} 秒`,
    settings: { play: 'tap', challenge: 'landmark', scope: 'mainland', pool: 'popular', difficulty: 'easy', count: BLITZ }
  },
  SHAPES
];
