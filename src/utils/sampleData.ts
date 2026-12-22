import { ScriptRow } from '../types/studio';

/**
 * Deterministic 4-language manga anime script sample showcasing all 7 preset
 * characters, multi-line cells (in-cell newlines), and acting direction notes.
 */
export const SAMPLE_SCRIPT_ROWS: ScriptRow[] = [
  {
    uid: 'sample-row-001',
    id: '001',
    characterId: 'NARRATION',
    text: {
      ja: 'ここは東京・下町の小さな制作スタジオ。\n今日も4ヶ国語同時配信に向けた戦いが始まる！',
      en: 'Welcome to a tiny production studio in downtown Tokyo.\nToday, the battle for a four-language launch begins!',
      ko: '여기는 도쿄 변두리의 작은 제작 스튜디오.\n오늘도 4개 국어 동시 공개를 향한 전쟁이 시작된다!',
      fr: 'Voici un petit studio de création au cœur de Tokyo.\nAujourd’hui commence la course au lancement en quatre langues !',
    },
    direction: '明るくテンポ良く、YouTube冒頭の掴みとして軽快に',
  },
  {
    uid: 'sample-row-002',
    id: '002',
    characterId: 'NAO',
    text: {
      ja: 'よしみんな！今回の新作アニメ、世界中にバズらせるぞーっ！',
      en: 'Alright everyone! Let’s make this new anime go viral around the world!',
      ko: '좋아 다들! 이번 신작 애니, 전 세계로 대박 내보자고!',
      fr: 'Allez l’équipe ! On va faire exploser ce nouvel animé dans le monde entier !',
    },
    direction: '熱血で前のめりに、拳を突き上げる勢いで',
  },
  {
    uid: 'sample-row-003',
    id: '003',
    characterId: 'OYA',
    text: {
      ja: 'おっしゃー！任せてくださいNAOさん！\nあ、編集プロジェクトの保存先どこでしたっけ？',
      en: 'Heck yeah! Leave it to me, Nao!\nWait... where did I save the editing project again?',
      ko: '좋았어! 저한테 맡겨주세요 나오 형님!\n어, 근데 편집 프로젝트 어디다 저장했더라?',
      fr: 'Carrément ! Laisse-moi gérer ça, Nao !\nEuh... j’ai sauvegardé le projet de montage où déjà ?',
    },
    direction: '前半はノリノリ、後半で急にうっかり焦るトーンへ切り替え',
  },
  {
    uid: 'sample-row-004',
    id: '004',
    characterId: 'JUN',
    text: {
      ja: '落ち着きたまえ。スプレッドシートの確定台本を基準にすれば、手戻りはゼロになる。',
      en: 'Calm down. If we treat the finalized spreadsheet as our single source of truth, rework drops to zero.',
      ko: '진정해. 스프레드시트의 확정 대본을 기준으로 삼으면 재작업은 제로가 돼.',
      fr: 'Du calme. Si l’on s’appuie sur le script validé du tableur, les retouches tombent à zéro.',
    },
    direction: '眼鏡を直すように冷静沈着、論理的で落ち着いた解説口調',
  },
  {
    uid: 'sample-row-005',
    id: '005',
    characterId: 'TAKA',
    text: {
      ja: '英語と韓国語、それにフランス語のニュアンスもバッチリ確認済みだよ。',
      en: 'I already double-checked the nuance across English, Korean, and French.',
      ko: '영어랑 한국어, 그리고 프랑스어 뉘앙스까지 완벽하게 검수 끝냈어.',
      fr: 'J’ai déjà vérifié toutes les nuances en anglais, en coréen et en français.',
    },
    direction: 'クールでスマート、余裕のある自然なトーンで',
  },
  {
    uid: 'sample-row-006',
    id: '006',
    characterId: 'SHELF',
    text: {
      ja: 'ふふん、ボクがセリフIDと音声キャッシュを完璧に見張ってるから安心してよね！',
      en: 'Heh, don’t worry—I’m keeping a close eye on every line ID and audio cache!',
      ko: '흐흥, 내가 대사 ID랑 음성 캐시를 완벽하게 감시하고 있으니까 안심하라구!',
      fr: 'Héhé, t’inquiète pas, je surveille chaque identifiant de réplique et le cache audio !',
    },
    direction: 'おませで生意気キュートに、自信満々な妖精ボイスで',
  },
  {
    uid: 'sample-row-007',
    id: '007',
    characterId: 'TATU',
    text: {
      ja: 'がはは！収録が終わったら俺の店で祝杯だ！焼き鳥たっぷり焼いて待ってるぜ！',
      en: 'Hahaha! Once recording wraps, drinks are on me at my place! I’ll have plenty of yakitori sizzling!',
      ko: '하하하! 녹음 끝나면 내 가게에서 축배 들자고! 야키토리 잔뜩 구워놓고 기다릴게!',
      fr: 'Hahaha ! Dès que l’enregistrement est fini, on fête ça chez moi ! Je vous prépare plein de yakitoris !',
    },
    direction: '豪快に笑い飛ばす威勢の良さ、人情味たっぷりに',
  },
];
