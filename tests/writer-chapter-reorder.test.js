'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const library = require('../src/main/library');
const { displayChapters, moveChapter, mergeChapters } = require('../src/renderer/chapter-order');

test('手动拖动调整章节顺序后落盘再读取，保持自定义顺序和标记', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ciweimao-chapter-reorder-'));
  try {
    const initial = library.saveBook(dir, {
      bookId: 'book_reorder',
      name: '顺序测试',
      chapters: [
        { id: 'c1', title: '第1章 起', volume: '第一卷', content: '一' },
        { id: 'c2', title: '第2章 承', volume: '第一卷', content: '二' },
        { id: 'c3', title: '第3章 转', volume: '第一卷', content: '三' },
        { id: 'c4', title: '第4章 合', volume: '第二卷', content: '四' },
      ],
    }).book;
    assert.equal(initial.chapterOrderManual, false);

    // 把第3章拖到第1章前面
    const moved1 = moveChapter(initial, 'c3', { chapterId: 'c1', position: 'before' });
    assert.equal(moved1.changed, true);
    library.saveBook(dir, {
      ...initial,
      chapterOrderManual: true,
      chapters: moved1.chapters,
    });

    const reopened = library.getBook(dir, 'book_reorder');
    assert.equal(reopened.chapterOrderManual, true);
    assert.deepEqual(
      displayChapters(reopened).map((c) => `${c.volume}:${c.id}`),
      ['第一卷:c3', '第一卷:c1', '第一卷:c2', '第二卷:c4'],
    );
    assert.deepEqual(reopened.chapters.map((c) => c.index), [1, 2, 3, 4]);

    // 再把第2章跨卷拖到第二卷第4章后面，且后续保存未显式传 chapterOrderManual 时不会丢掉标记
    const moved2 = moveChapter(reopened, 'c2', { chapterId: 'c4', position: 'after' });
    assert.equal(moved2.changed, true);
    assert.equal(moved2.volume, '第二卷');
    library.saveBook(dir, {
      bookId: 'book_reorder',
      name: reopened.name,
      chapters: moved2.chapters,
    });

    const reopened2 = library.getBook(dir, 'book_reorder');
    assert.equal(reopened2.chapterOrderManual, true);
    assert.deepEqual(
      displayChapters(reopened2).map((c) => `${c.volume}:${c.id}`),
      ['第一卷:c3', '第一卷:c1', '第二卷:c4', '第二卷:c2'],
    );

    // 增量同步新章节时仍保留手动顺序，只把新章节排正序并追加进对应分卷
    const merged = mergeChapters(reopened2, [
      { id: 'c6', title: '第6章 续二', volume: '第二卷', content: '六' },
      { id: 'c5', title: '第5章 续一', volume: '第二卷', content: '五' },
    ]);
    assert.deepEqual(
      merged.map((c) => `${c.volume}:${c.id}`),
      ['第一卷:c3', '第一卷:c1', '第二卷:c4', '第二卷:c2', '第二卷:c5', '第二卷:c6'],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('码字台章节列表具备拖动排序标记且不向正文写入 text/plain', () => {
  const root = path.join(__dirname, '..');
  const appSrc = fs.readFileSync(path.join(root, 'src', 'renderer', 'app.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(root, 'src', 'renderer', 'style.css'), 'utf8');

  assert.ok(appSrc.includes('data-writer-chapter-row='), '章节行应带拖动标识属性');
  assert.ok(appSrc.includes('draggable="true"'), '章节行应启用原生拖动');
  assert.ok(appSrc.includes("application/x-ciweimao-chapter"), '应使用自定义拖拽 MIME，避免落入正文框粘贴 id');
  assert.ok(appSrc.includes('window.ChapterOrder.moveChapter('), '放手后应通过 ChapterOrder.moveChapter 计算新顺序');
  assert.ok(cssSrc.includes('.writer-chapter-row.is-drop-before::before'), '应有向上落点指示线样式');
  assert.ok(cssSrc.includes('.writer-chapter-row.is-drop-after::after'), '应有向下落点指示线样式');
  assert.ok(cssSrc.includes('.writer-volume-name.is-drop-into'), '应有拖入分卷高亮样式');
});
