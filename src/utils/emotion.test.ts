import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLeadingEmotion,
  EMOTION_PRESETS,
  extractLeadingEmotion,
  getEmotionStyleCue,
  inferEmotionFromDirectionText,
  normalizeEmotionId,
} from './emotion';

test('EMOTION_PRESETS defines all 11 requested emotions in exact order', () => {
  assert.deepEqual(
    EMOTION_PRESETS.map((e) => e.id),
    ['喜び', '興奮', '驚き', '焦り', '怒り', '悲しみ', '呆れ', '照れ', '得意げ', '冷静', '小声']
  );
});

test('applyLeadingEmotion prepends, replaces, and removes emotion tag without losing free text', () => {
  // Prepend to empty text
  assert.equal(applyLeadingEmotion('', '喜び'), '【喜び】');

  // Prepend to existing free-text direction
  assert.equal(
    applyLeadingEmotion('拳を突き上げる勢いで', '興奮'),
    '【興奮】拳を突き上げる勢いで'
  );

  // Replace existing emotion tag cleanly (no stacking)
  assert.equal(
    applyLeadingEmotion('【興奮】拳を突き上げる勢いで', '焦り'),
    '【焦り】拳を突き上げる勢いで'
  );

  // Clear emotion tag back to 指定なし while preserving free text
  assert.equal(
    applyLeadingEmotion('【焦り】拳を突き上げる勢いで', ''),
    '拳を突き上げる勢いで'
  );

  // Non-preset 【custom】 tags are preserved rather than stripped
  assert.equal(
    applyLeadingEmotion('【モノローグ】静かに語る', '小声'),
    '【小声】【モノローグ】静かに語る'
  );
});

test('extractLeadingEmotion and getEmotionStyleCue detect preset tags accurately', () => {
  assert.equal(extractLeadingEmotion('【小声】こっそり耳打ち'), '小声');
  assert.equal(extractLeadingEmotion('普通のト書き'), '');
  assert.equal(extractLeadingEmotion('【未定義タグ】本文'), '');
  assert.ok(getEmotionStyleCue('【小声】こっそり耳打ち')?.includes('whispered'));
  assert.equal(getEmotionStyleCue('普通のト書き'), undefined);
});

test('normalizeEmotionId and inferEmotionFromDirectionText handle brackets, labels, and descriptive Japanese cues', () => {
  assert.equal(normalizeEmotionId('【興奮】'), '興奮');
  assert.equal(normalizeEmotionId('感情: 喜び'), '喜び');
  assert.equal(normalizeEmotionId('指定なし'), '');
  assert.equal(normalizeEmotionId('慌てた感じ'), '焦り');
  assert.equal(inferEmotionFromDirectionText('[怒り] 机を叩く'), '怒り');
  assert.equal(inferEmotionFromDirectionText('ため息をつきながらボソッと'), '小声');
  assert.equal(inferEmotionFromDirectionText('少し慌てて言い訳する'), '焦り');
});

