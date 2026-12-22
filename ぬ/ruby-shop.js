/* ===== ステラルビー交換所 専用JS（ruby-shop.js） ===== */
(function () {
  const SHOP_ITEMS = {
    still: [
      { code: "FIG-01", tag: "一枚絵", title: "深夜の工房と居眠り", desc: "月末の電気代計算を終えたあと、椅子の上で丸くなって眠る少女の記録。", cost: 5, hasVisual: true },
      { code: "FIG-02", tag: "一枚絵", title: "賢者の核が輝く夜", desc: "最高純度の鉱石を前に、珍しく目を輝かせる錬金術師のスケッチ。", cost: 6, hasVisual: true },
      { code: "FIG-03", tag: "設定画", title: "初期工房の見取り図", desc: "おじいちゃんが遺した古いターミナルと配管の設計図面。", cost: 3, hasVisual: true },
      { code: "FIG-04", tag: "一枚絵", title: "雨の日のティータイム", desc: "採掘をお休みして、温かいハーブティーを淹れてくれた日の記録。", cost: 8, hasVisual: true }
    ],
    voice: [
      { code: "VOC-01", tag: "会話追加 +15", title: "深夜の雑談集", desc: "タイトル画面で話しかけたときのセリフが15種類追加されます。", cost: 4 },
      { code: "VOC-02", tag: "会話追加 +15", title: "おじいちゃんの昔話", desc: "先代工房長と少女の過去に関するセリフが15種類追加されます。", cost: 4 }
    ],
    story: [
      { code: "LOG-01", tag: "短編・全3話", title: "第壱章：猫耳と古い端末", desc: "彼女がこの工房に住み着くことになった最初の日の記録。", cost: 6 },
      { code: "LOG-02", tag: "短編・全3話", title: "第弐章：真夜中のポーション", desc: "誰も飲まないはずの「くず鉄ポーション」を作っていた本当の理由。", cost: 10 }
    ]
  };

  let currentTab = "still";
  let toastTimer = null;

  // 本体の共通セーブデータ（SYSTEM_KEY）を読み書きするヘルパー
  function getSysKey() {
    return (window.ALCHEMY_DATA && window.ALCHEMY_DATA.SYSTEM_KEY) || "alchemy_workshop_system_v1";
  }

  function readSystemData() {
    try {
      const raw = JSON.parse(localStorage.getItem(getSysKey()));
      if (raw && typeof raw === "object") {
        if (typeof raw.ruby !== "number") raw.ruby = 0;
        if (!raw.unlockedRubyItems || typeof raw.unlockedRubyItems !== "object") {
          raw.unlockedRubyItems = {};
        }
        return raw;
      }
    } catch (e) {}
    return { ruby: 0, unlockedRubyItems: {} };
  }

  function writeSystemData(sys) {
    try {
      localStorage.setItem(getSysKey(), JSON.stringify(sys));
    } catch (e) {}
  }

  function showArchiveToast(message, isError) {
    const toast = document.getElementById("archive-toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.toggle("is-error", !!isError);
    toast.classList.remove("is-visible");
    void toast.offsetWidth;
    toast.classList.add("is-visible");

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove("is-visible");
    }, 2400);
  }
  function renderRubyShop() {
    const sys = readSystemData();
    const countEl = document.getElementById("ruby-shop-count");
    if (countEl) countEl.textContent = sys.ruby || 0;

    const container = document.getElementById("ruby-shop-content");
    if (!container) return;

    const items = SHOP_ITEMS[currentTab] || [];
    const unlockedMap = sys.unlockedRubyItems || {};

    container.innerHTML = items.map((item, idx) => {
      const isUnlocked = !!unlockedMap[item.code];
      return `
        <article class="folio-card ${item.hasVisual ? "" : "is-compact"} ${isUnlocked ? "is-unlocked-card" : ""}" data-card-idx="${idx}">
          <div class="folio-top">
            <div class="folio-meta">
              <span class="folio-code">${item.code}</span>
              <span>${item.tag}</span>
            </div>
            ${item.hasVisual ? `<div class="folio-visual">[ ${isUnlocked ? "閲覧可能" : "未封印イラスト"} ]</div>` : ""}
            <h3 class="folio-title">${item.title}</h3>
            <p class="folio-desc">${item.desc}</p>
          </div>
          <div class="folio-foot">
            <div class="folio-cost"><span>♦</span>${item.cost} ルビー</div>
            <button type="button" class="btn-exchange ${isUnlocked ? "is-unlocked" : ""}" data-idx="${idx}">
              ${isUnlocked ? "閲覧する" : "封印を解く"}
            </button>
          </div>
        </article>
      `;
    }).join("");

    container.querySelectorAll(".btn-exchange").forEach(btn => {
      btn.onclick = () => {
        const idx = Number(btn.dataset.idx);
        const item = items[idx];
        const latestSys = readSystemData();
        const isUnlocked = !!latestSys.unlockedRubyItems[item.code];
        const card = container.querySelector(`.folio-card[data-card-idx="${idx}"]`);

        if (isUnlocked) {
          showArchiveToast(`✦ 「${item.title}」を開きました（※閲覧ビュー準備中）`, false);
          return;
        }

        if ((latestSys.ruby || 0) >= item.cost) {
          latestSys.ruby -= item.cost;
          latestSys.unlockedRubyItems[item.code] = true;
          writeSystemData(latestSys);
          renderRubyShop();

          const updatedCard = container.querySelector(`.folio-card[data-card-idx="${idx}"]`);
          if (updatedCard) {
            updatedCard.classList.remove("is-shine");
            void updatedCard.offsetWidth;
            updatedCard.classList.add("is-shine");

            clearTimeout(updatedCard._shineTimer);
            updatedCard._shineTimer = setTimeout(() => {
              updatedCard.classList.remove("is-shine");
            }, 1500);
          }
          showArchiveToast(`✦ 「${item.title}」の封印を解除しました！`, false);
        } else {
          if (card) {
            card.classList.remove("is-shake");
            void card.offsetWidth;
            card.classList.add("is-shake");

            clearTimeout(card._shakeTimer);
            card._shakeTimer = setTimeout(() => {
              card.classList.remove("is-shake");
            }, 1500);
          }
          showArchiveToast(`♦ ルビーが足りません！（必要：${item.cost}個 / 所持：${latestSys.ruby || 0}個）`, true);
        }
      };
    });
  }

  document.querySelectorAll("#ruby-shop-screen .bookmark-tab").forEach(tab => {
    tab.onclick = () => {
      document.querySelectorAll("#ruby-shop-screen .bookmark-tab").forEach(t => t.classList.remove("is-active"));
      tab.classList.add("is-active");
      currentTab = tab.dataset.tab;
      renderRubyShop();
    };
  });

  const openBtn = document.getElementById("title-ruby-shop");
  if (openBtn) {
    openBtn.addEventListener("click", renderRubyShop);
  }

  window.renderRubyShop = renderRubyShop;
  renderRubyShop();
})();
