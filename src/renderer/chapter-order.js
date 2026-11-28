'use strict';

/**
 * 章节目录的显示顺序。
 *
 * 目录数组的顺序取决于它是从哪来的：本地新建是追加到末尾（正序），
 * 从后台同步下来的是站点目录的顺序（新在前）。同一本书里两种来源混在一起，
 * 就会出现「前几条正序、后面倒序」这种看着很乱的状态。
 *
 * 这里只负责算出「该怎么排」，不改动存盘数据：
 *   卷内 —— 按章节号从小到大；读不出编号的（公告、楔子、番外）排在本卷最前，保持原相对顺序
 *   卷间 —— 按该卷最小章节号从小到大
 *
 * 单独放一个文件是为了能在 Node 里直接测：app.js 一加载就要 document，require 不了。
 */
(function (root) {
  const DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const UNITS = { 十: 10, 百: 100, 千: 1000 };

  /** 「101」「１２」「一百零一」「十二」→ 数字；认不出来返回 NaN */
  function numberFromText(text) {
    const normalized = String(text == null ? '' : text).replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 65296));
    if (/^\d+$/.test(normalized)) return Number(normalized);
    let total = 0;
    let section = 0;
    let number = 0;
    for (const char of normalized) {
      if (Object.prototype.hasOwnProperty.call(DIGITS, char)) {
        number = DIGITS[char];
      } else if (char === '万') {
        total += (section + number) * 10000;
        section = 0;
        number = 0;
      } else if (UNITS[char]) {
        section += (number || 1) * UNITS[char];
        number = 0;
      } else {
        return NaN;
      }
    }
    return total + section + number;
  }

  /**
   * 从标题里读章节序号：「第101章」「第 101 章」「第十二回」「101 大结局」都认。
   * 读不出来返回 null —— 这类是特殊章节，不参与编号排序。
   */
  function chapterSeq(title) {
    const text = String(title == null ? '' : title);
    const matched = text.match(/第\s*([0-9０-９零〇一二三四五六七八九十百千万两]{1,10})\s*[章节回篇]/);
    if (matched) {
      const num = numberFromText(matched[1]);
      if (Number.isFinite(num)) return num;
    }
    // 有些书不带「第…章」，直接以数字开头
    const lead = text.match(/^\s*([0-9]{1,5})(?:\D|$)/);
    if (lead) return Number(lead[1]);
    return null;
  }

  /**
   * 按分卷首次出现的顺序把章节聚成卷组，组内保持原相对顺序。
   * 用于手动排序模式：不按章节号重排，但保证同一卷的章节始终连续在一起。
   */
  function groupByVolumeOrder(chapters) {
    const groups = new Map();
    chapters.forEach((chapter) => {
      const volume = chapter && chapter.volume;
      if (!groups.has(volume)) groups.set(volume, []);
      groups.get(volume).push(chapter);
    });
    return [...groups.values()].flat();
  }

  /**
   * 返回按显示顺序排好的章节数组（不改动入参）。
   *
   * - 默认（未手动排过序）：卷内按章节号升序、卷间按最小章节号升序；
   * - 手动排过序（book.chapterOrderManual === true）：尊重用户拖出来的顺序，
   *   只确保同一卷的章节聚在一起，不再按标题里的数字重新洗牌。
   *
   * @param {Object} book { chapters: [{ title, volume }], chapterOrderManual?: boolean }
   */
  function displayChapters(book) {
    const chapters = Array.isArray(book && book.chapters) ? book.chapters : [];
    if (book && book.chapterOrderManual) {
      return groupByVolumeOrder(chapters);
    }

    const groups = new Map();
    chapters.forEach((chapter) => {
      const volume = chapter.volume;
      if (!groups.has(volume)) groups.set(volume, []);
      groups.get(volume).push(chapter);
    });

    const entries = [...groups.entries()].map(([volume, list], uploadOrder) => {
      const decorated = list.map((chapter, index) => ({ chapter, index, seq: chapterSeq(chapter.title) }));
      decorated.sort((a, b) => {
        if (a.seq == null && b.seq == null) return a.index - b.index;
        if (a.seq == null) return -1;
        if (b.seq == null) return 1;
        if (a.seq !== b.seq) return a.seq - b.seq;
        return a.index - b.index;
      });
      // 整卷都没有编号时用 Infinity，这类卷排在带编号的卷前面
      const minSeq = decorated.reduce((min, x) => (x.seq == null ? min : Math.min(min, x.seq)), Infinity);
      /*
       * 卷内最早那一章的创建号（站点自增 ID，随创作时间递增）。
       *
       * 多卷本里作者常常每卷重新从「第1章」编号，卷间只比 minSeq 会全部打平，
       * 于是退化成「谁先出现在数组里谁在前」—— 而后台目录是「最新的一卷在最前」，
       * 整本书的顺序就翻过来了（新卷在前、第一卷在最后）。
       * 打平时用它定先后：先开的那一卷 chapterId 更小。
       */
      const beginId = list.reduce((min, chapter) => {
        const n = Number(chapter && chapter.chapterId);
        return Number.isFinite(n) && n < min ? n : min;
      }, Infinity);
      return { volume, list: decorated.map((x) => x.chapter), minSeq, beginId, uploadOrder };
    });

    entries.sort((a, b) => {
      const left = a.minSeq === Infinity ? -1 : a.minSeq;
      const right = b.minSeq === Infinity ? -1 : b.minSeq;
      if (left !== right) return left - right;
      if (a.beginId !== b.beginId) return a.beginId - b.beginId;
      return a.uploadOrder - b.uploadOrder;
    });

    return entries.flatMap((entry) => entry.list);
  }

  function orderChanged(before, after) {
    if (before.length !== after.length) return true;
    for (let i = 0; i < before.length; i += 1) {
      if (String(before[i].id) !== String(after[i].id) || before[i].volume !== after[i].volume) {
        return true;
      }
    }
    return false;
  }

  /**
   * 拖动章节调整位置（纯函数，不改动入参）。
   *
   * 始终从当前显示顺序出发计算目标位置：即便这本书此前从未手动排过序、
   * 底层数组里还是混合顺序，第一次拖动也一定从用户眼前看到的顺序起算。
   *
   * @param {Object} book { chapters, chapterOrderManual }
   * @param {string|number} sourceId 被拖动的章节 id
   * @param {{ chapterId?: string|number, position?: 'before'|'after'|'start'|'end', volume?: string }} target
   * @returns {{ chapters: Array, changed: boolean, volume: string }}
   */
  function moveChapter(book, sourceId, target) {
    const ordered = displayChapters(book);
    const sid = String(sourceId == null ? '' : sourceId);
    if (!sid || !target || typeof target !== 'object') {
      return { chapters: ordered, changed: false, volume: '' };
    }
    const sourceIdx = ordered.findIndex((c) => String(c.id) === sid);
    if (sourceIdx < 0) return { chapters: ordered, changed: false, volume: '' };

    const source = ordered[sourceIdx];
    const rest = ordered.slice(0, sourceIdx).concat(ordered.slice(sourceIdx + 1));

    // 情况 1：拖到另一章的前面或后面（可跨卷，落点卷随目标章）
    if (target.chapterId != null && String(target.chapterId) !== '') {
      const tid = String(target.chapterId);
      if (tid === sid) return { chapters: ordered, changed: false, volume: source.volume };
      const targetIdx = rest.findIndex((c) => String(c.id) === tid);
      if (targetIdx < 0) return { chapters: ordered, changed: false, volume: source.volume };
      const destVolume = rest[targetIdx].volume;
      const moved = { ...source, volume: destVolume };
      const insertAt = target.position === 'after' ? targetIdx + 1 : targetIdx;
      rest.splice(insertAt, 0, moved);
      const next = groupByVolumeOrder(rest);
      return { chapters: next, changed: orderChanged(ordered, next), volume: destVolume };
    }

    // 情况 2：拖到分卷标题上（归入该卷的开头或末尾）
    if (target.volume != null && String(target.volume) !== '') {
      const destVolume = String(target.volume);
      const moved = { ...source, volume: destVolume };
      let firstIdx = -1;
      let lastIdx = -1;
      for (let i = 0; i < rest.length; i += 1) {
        if (rest[i].volume === destVolume) {
          if (firstIdx < 0) firstIdx = i;
          lastIdx = i;
        }
      }
      if (firstIdx < 0) {
        // 原卷只剩这一章且拖回了自己卷头 → 放回原位（无变化）；若是新卷则追加到末尾
        if (source.volume === destVolume) {
          return { chapters: ordered, changed: false, volume: destVolume };
        }
        rest.push(moved);
      } else {
        const insertAt = target.position === 'start' ? firstIdx : lastIdx + 1;
        rest.splice(insertAt, 0, moved);
      }
      const next = groupByVolumeOrder(rest);
      return { chapters: next, changed: orderChanged(ordered, next), volume: destVolume };
    }

    return { chapters: ordered, changed: false, volume: source.volume };
  }

  /**
   * 增量同步合入新章节时的排序：
   * - 未手动排过序的书：整本按章节号重新排顺；
   * - 已手动排过序的书：保留本地既有顺序，只把新拉下来的章节排成正序并追加进各自的分卷。
   */
  function mergeChapters(book, incoming) {
    const added = Array.isArray(incoming) ? incoming : [];
    const existing = Array.isArray(book && book.chapters) ? book.chapters : [];
    if (!book || !book.chapterOrderManual) {
      return displayChapters({ chapters: existing.concat(added) });
    }
    const base = displayChapters(book);
    const orderedAdded = displayChapters({ chapters: added });
    return groupByVolumeOrder(base.concat(orderedAdded));
  }

  const api = { numberFromText, chapterSeq, displayChapters, moveChapter, mergeChapters };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ChapterOrder = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
