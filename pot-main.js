/*
    * JavaScript目次
    * ※既存の実行順を最優先し、処理の移動は行っていません。
    * 00 全体構造・実行スコープ（メインIIFE）
    * 01 基本設定・定数・ゲーム共通変数
    * 02 DOM取得ヘルパー
    * 03 音量設定・BGM・効果音
    * 04 通知キュー・通知表示
    * 05 初期状態・機械データ
    * 06 セーブ／ロード・複数スロット・共通実績／長期目標
    * 07 素材・機械検索・電力・ゲーム内時計
    * 08 ターミナル出力・素材抽選・素材スタック
    * 09 システムログ・機械の自動動作
    * 10 機械状況パネル・素材スタック描画
    * 11 時間経過・生産処理
    * 12 月末精算・報告書・画面ダイアログ
    * 13 ショップ・機械詳細・強化
    * 14 コマンド解析・コマンド実行
    * 15 ステータスバー・レベル表示・所持金アニメーション
    * 16 タイトル画面・開始／再開・画面遷移
    * 17 初心者ミッション・実績・コマンドリスト拡張
    * 18 オープニング演出・音声解放・共通イベント
    * 19 錬金術師との会話・会話回数実績
    * 20 UIイベント登録・定期更新・自動セーブ
    * 21 クリック演出（独立した内側IIFE）
    * 22 グローバル初期化アクセサ（メインIIFEの外側）
    */

// ===== ゲーム処理の開始 =====
// メインIIFE：ゲーム内部の変数や関数をこの中にまとめ、意図しない外部アクセスを防ぎます。
// このIIFEの中では、後続の関数・イベント登録・タイマーが同じ状態データを共有します。
(function () {
    // ------------------------------------------------------------
    // 01 基本設定：素材名・価格・機械名・難易度・時間などの共通値
    // ------------------------------------------------------------
    var D = window.ALCHEMY_DATA;
    var MAT = D.MAT, PRICE = D.PRICE, TN = D.TN, BASE = D.BASE, MC = D.MC;
    var MONTH = D.MONTH, DAY = MONTH / 30, KEY = D.KEY, GLASS_PRICE = D.GLASS_PRICE;
    var DIFFICULTIES = D.DIFFICULTIES;
    var S, pend = null, gameStarted = false, howtoFromTitle = false;

    function electricityDivisor() { return DIFFICULTIES[S && S.difficulty] ? DIFFICULTIES[S.difficulty].divisor : 10; }
    function difficultyName(key) { return (DIFFICULTIES[key] || DIFFICULTIES.normal).name; }
    function compactNumber(value) {
        var n = Math.abs(Number(value) || 0), sign = Number(value) < 0 ? "-" : "";
        if (n < 1000) return sign + Math.round(n).toLocaleString();
        var units = [{ v: 1e12, s: "T" }, { v: 1e9, s: "B" }, { v: 1e6, s: "M" }, { v: 1e3, s: "K" }];
        for (var ci = 0; ci < units.length; ci++) {
            if (n >= units[ci].v) {
                var scaled = n / units[ci].v;
                var digits = scaled >= 100 ? 0 : (scaled >= 10 ? 1 : 2);
                return sign + Number(scaled.toFixed(digits)).toString() + units[ci].s;
            }
        }
        return sign + Math.round(n).toLocaleString();
    }

    // ★機械の解禁レベル一覧
    var MACHINE_UNLOCKS = [
        { lv: 1, name: "調合機械Lv1" },
        { lv: 2, name: "素材移動機械Lv1" },
        { lv: 3, name: "魔水汲み機械Lv1" },
        { lv: 4, name: "採掘機械Lv1" },
        { lv: 5, name: "泉ポンプLv1" },
        { lv: 5, name: "発電機Lv1" },
        { lv: 7, name: "ガラス片採掘機Lv1" },
        { lv: 8, name: "空瓶生成機Lv1" },
        { lv: 12, name: "特別調合機械Lv1" },
        { lv: 13, name: "特別移動機械Lv1" }
    ];

    // ★魔導書の解禁レベル一覧
    var GRIMOIRE_UNLOCKS = [
        { lv: 5,  name: "効率化の魔導書" },
        { lv: 6,  name: "技術力の魔導書" },
        { lv: 8,  name: "魔水活性の魔導書" },
        { lv: 9,  name: "電気の魔導書" },
        { lv: 10, name: "ガラスの魔導書" },
        { lv: 11, name: "深照光の魔導書" },
        { lv: 15, name: "調合の魔導書" }
    ];

    function recordSale(amount) {
        amount = Math.max(0, Number(amount) || 0);
        if (!amount) return;
        S.lifetimeSales = (S.lifetimeSales || 0) + amount;
        S.levelProgress = (S.levelProgress || 0) + amount;
        if (S.nextLevelGoal == null || S.nextLevelGoal <= 0) S.nextLevelGoal = 120;

        while (S.levelProgress >= S.nextLevelGoal) {
            S.levelProgress -= S.nextLevelGoal;
            S.level = (S.level || 1) + 1;
            // 1.15 → 1.38 に変更（Lv.15までじっくりやり込めるカーブ）
            S.nextLevelGoal = Math.ceil(S.nextLevelGoal * 1.38);

            // 1.4 → 1.35 に変更（必要売上の伸びと歩調を合わせる）
            var levelReward = Math.round(30 * Math.pow(1.35, S.level - 2));
            if (!Array.isArray(S.pendingLevelRewards)) S.pendingLevelRewards = [];
            S.pendingLevelRewards.push({ level: S.level, amount: levelReward });

            playSfx("レベルアップ.mp3");
            enqueueNotification("reward", { level: S.level, amount: levelReward });

            // このレベルで新しく解禁された要素を集める
            var unlockedItems = [];
            MACHINE_UNLOCKS.forEach(function (m) {
                if (m.lv === S.level) unlockedItems.push("機械「" + m.name + "」");
            });
            GRIMOIRE_UNLOCKS.forEach(function (g) {
                if (g.lv === S.level) unlockedItems.push("魔導書「" + g.name + "」");
            });
            if (S.level === 5) unlockedItems.push("「蒸気採掘ソフトver.1」");
            if (S.level === 12) unlockedItems.push("「蒸気採掘ソフトver.2」（※ver.1所持で購入可）");
            if (S.level === 15) {
                unlockedItems.push("上位レシピの自力調合（レシピ8〜10）");
            }



            // 表示メッセージをスッキリ組み立てる
            var msg = [
                "◆ プレイヤーレベルアップ！ Lv." + S.level,
                "魔法商業協会からのお祝い資金：+" + levelReward + "G"
            ];
            if (unlockedItems.length > 0) {
                msg.push("★ 新規解禁：" + unlockedItems.join("、"));
            }
            // Lv.15未満の間だけ「自力レシピ解放までの残りレベル」を表示
            if (S.level < 15) {
                msg.push("※上位レシピの自力調合まであと " + (15 - S.level) + " レベル");
            }

            out(msg.join("\n"), "g");
        }
        // ★追加：売上が入るたびに長期目標・自己ベストを即座に更新
        if (typeof updateSystemProgressAndGoals === "function") {
            updateSystemProgressAndGoals();
        }
    }



    // ------------------------------------------------------------
    // 02 DOM取得：IDを指定してHTML要素を取得する共通ヘルパー
    // ------------------------------------------------------------
    // 【2】HTML要素をIDで取得する簡易関数
    var $ = function (i) { return document.getElementById(i) };

    // ------------------------------------------------------------
    // 03 音声：音量設定の保存、BGMの切替・フェード、効果音の再生
    // ------------------------------------------------------------
    // 音量設定・音源管理（ゲームデータとは独立）
    var AUDIO_SETTINGS_KEY = "alchemy-ws-audio-v1";
    var audioSettings = { bgm: 0.5, sfx: 0.7 }, audioUnlocked = false, bgmTracks = {}, sfxTracks = {}, activeSfx = [];
    var notificationQueue = [], notificationSerial = 0;
    var settingsFromTitle = false, settingsPreviousPaused = false, settingsToastTimer = null;
    function loadAudioSettings() {
        try { var a = JSON.parse(localStorage.getItem(AUDIO_SETTINGS_KEY)); if (a) { if (isFinite(a.bgm)) audioSettings.bgm = Math.max(0,Math.min(1,Number(a.bgm))); if (isFinite(a.sfx)) audioSettings.sfx = Math.max(0,Math.min(1,Number(a.sfx))); } } catch(e) {}
        syncAudioSettingsUI();
    }
    function saveAudioSettings() { try { localStorage.setItem(AUDIO_SETTINGS_KEY,JSON.stringify(audioSettings)); } catch(e) {} }
    function syncAudioSettingsUI() {
        if (!$('settings-bgm-volume')) return;
        $('settings-bgm-volume').value = Math.round(audioSettings.bgm*100); $('settings-sfx-volume').value = Math.round(audioSettings.sfx*100);
        $('settings-bgm-value').textContent = Math.round(audioSettings.bgm*100)+"%"; $('settings-sfx-value').textContent = Math.round(audioSettings.sfx*100)+"%";
    }
    function getBgmTrack(key, filename) {
        if (!bgmTracks[key] && typeof Audio !== "undefined") { bgmTracks[key] = new Audio("音楽ファイル/"+filename); bgmTracks[key].loop = true; bgmTracks[key].preload = "auto"; bgmTracks[key].volume = audioSettings.bgm; }
        return bgmTracks[key] || null;
    }
    function fadeAudio(audio,target,duration,stopAtEnd) {
        if (!audio) return; if (audio._fadeFrame) cancelAnimationFrame(audio._fadeFrame);
        var from = Number(audio.volume)||0, start = performance.now(), span = Math.max(1,duration||1);
        function step(now) { var r=Math.min(1,(now-start)/span); audio.volume=Math.max(0,Math.min(1,from+(target-from)*r)); if(r<1) audio._fadeFrame=requestAnimationFrame(step); else { audio._fadeFrame=null; if(stopAtEnd){audio.pause();try{audio.currentTime=0}catch(e){}} } }
        audio._fadeFrame=requestAnimationFrame(step);
    }
    function startTrack(audio,fadeIn) {
        if(!audio)return; if(audio._fadeFrame)cancelAnimationFrame(audio._fadeFrame); audio._fadeFrame=null;
        if(audio.paused){audio.volume=fadeIn?0:audioSettings.bgm;var p=audio.play();if(p&&p.catch)p.catch(function(){});}
        if(fadeIn)fadeAudio(audio,audioSettings.bgm,fadeIn,false);else audio.volume=audioSettings.bgm;
    }
    function startTitleBgm(){var a=getBgmTrack("title","OPBGM.mp3");if(a)startTrack(a,500);}
    var GAME_BGM_LIST = [
    { key: "game1", file: "ゲーム画面中BGM.mp3" },
    { key: "game2", file: "ゲーム画面中BGM2.mp3" },
    { key: "game3", file: "ゲーム画面中BGM3.mp3" }
    ];

    var lastGameBgmKey = "";

    function startGameBgm() {
        var alreadyPlaying = GAME_BGM_LIST.some(function(item) {
            return bgmTracks[item.key] && !bgmTracks[item.key].paused;
        });

        var picked;
        if (alreadyPlaying) {
            picked = GAME_BGM_LIST.find(function(item) {
                return bgmTracks[item.key] && !bgmTracks[item.key].paused;
            });
        } else {
            var candidates = GAME_BGM_LIST.filter(function(item) {
                return item.key !== lastGameBgmKey;
            });
            if (candidates.length === 0) candidates = GAME_BGM_LIST;
            picked = candidates[Math.floor(Math.random() * candidates.length)];
        }

        lastGameBgmKey = picked.key;

        var g = getBgmTrack(picked.key, picked.file);
        var c = getBgmTrack("clock", "ゲーム画面の裏で流す秒針の音.mp3");

        if (g) {
            g.loop = false;
            g.onended = function() {
                g.currentTime = 0;
                startGameBgm();
            };
        }

        if (bgmTracks.title && !bgmTracks.title.paused) {
            fadeAudio(bgmTracks.title, 0, 250, true);
        }

        if (audioUnlocked) {
            startTrack(g, 550);
            if (c && c.paused) startTrack(c, 550);
        }
    }

    function fadeOutTitleBgm(ms) {
    if (bgmTracks.title && !bgmTracks.title.paused) {
        fadeAudio(bgmTracks.title, 0, ms || 420, true);
    }
    }

    function fadeOutGameBgm(ms) {
    var tracks = GAME_BGM_LIST.map(function(item) {
        return bgmTracks[item.key];
    });
    tracks.push(bgmTracks.clock);

    tracks.forEach(function(a) {
        if (a && !a.paused) fadeAudio(a, 0, ms || 420, true);
    });
    }

        // ▼ ルビーショップ用BGM再生・フェードアウト
    function startRubyShopBgm() {
        var a = getBgmTrack("rubyShop", "ショップBGM.mp3"); // ← 用意したBGMファイル名に変更してください
        if (a) startTrack(a, 500);
    }

    function fadeOutRubyShopBgm(ms) {
        if (bgmTracks.rubyShop && !bgmTracks.rubyShop.paused) {
            fadeAudio(bgmTracks.rubyShop, 0, ms || 420, true);
        }
    }

    // 効果音はファイルごとにAudio要素を再利用する。重複再生時は空いている要素を使い、
    // 同時再生数が過去最大を超えた場合だけプールを拡張する。
    function playSfx(filename) {
        if (typeof Audio === "undefined") return;
        var pool = sfxTracks[filename] || (sfxTracks[filename] = []);
        var a = pool.find(function (track) { return track.paused || track.ended; });
        if (!a) {
            a = new Audio("音楽ファイル/" + filename);
            a.preload = "auto";
            a.addEventListener("ended", function () {
                activeSfx = activeSfx.filter(function (x) { return x !== a; });
            });
            pool.push(a);
        }
        try { a.currentTime = 0; } catch (e) {}
        a.volume = audioSettings.sfx;
        if (activeSfx.indexOf(a) < 0) activeSfx.push(a);
        var p = a.play();
        if (p && p.catch) p.catch(function () {
            activeSfx = activeSfx.filter(function (x) { return x !== a; });
        });
    }
    function applyAudioSettings(){Object.keys(bgmTracks).forEach(function(k){var a=bgmTracks[k];if(a&&!a.paused&&!a._fadeFrame)a.volume=audioSettings.bgm;});activeSfx.forEach(function(a){a.volume=audioSettings.sfx;});saveAudioSettings();syncAudioSettingsUI();}
    function unlockAudio() {
        audioUnlocked = true;
        // OPが終わっている時だけ、自動でBGMを鳴らすようにする
        if (window.isOpFinished) {
            if (gameStarted) startGameBgm();
            else startTitleBgm();
        }
    }

    // ------------------------------------------------------------
    // 04 通知：通知をキューに積み、画面表示・消去・報酬受け取りを管理
    // ------------------------------------------------------------
    // 共通通知キュー。報酬通知はクリック待機、将来用のtimed通知は時間経過で消える。
    function enqueueNotification(type, data) {
        var duration = (type === "timed") ? Math.max(500, Number((data || {}).duration) || 4000) : 0;

        var item = {
            id: ++notificationSerial,
            type: type,
            data: data || {},
            claimed: false,
            leaving: false,
            createdAt: Date.now(), // ← 生成時刻を記録（再描画ズレ防止用）
            duration: duration,
            timerId: null
        };
        notificationQueue.push(item);

        if (type === "timed") {
            item.timerId = setTimeout(function () {
                // 1. まず消えるアニメーション状態にする
                item.leaving = true;
                renderNotifications();

                // 2. アニメーション時間(0.3秒)待ってから完全に削除
                item.timerId = setTimeout(function () {
                    removeNotification(item.id);
                }, 300);
            }, duration);
            playSfx("実績用.mp3");
        }

        renderNotifications();
        return item.id;
    }

    // ゴミを残さず安全に通知を消す専用関数
    function removeNotification(id) {
        var idx = notificationQueue.findIndex(function (x) { return x.id === id; });
        if (idx === -1) return;

        var target = notificationQueue[idx];
        if (target.timerId) {
            clearTimeout(target.timerId);
            target.timerId = null;
        }
        notificationQueue.splice(idx, 1);
        renderNotifications();
    }

    function restoreRewardNotifications() {
        // 初期化前に、動いているタイマーをすべて止めてゴミを防ぐ
        notificationQueue.forEach(function (item) {
            if (item.timerId) clearTimeout(item.timerId);
        });
        notificationQueue = [];
        notificationSerial = 0;

        (S.pendingLevelRewards || []).forEach(function (r) {
            enqueueNotification("reward", { level: r.level, amount: r.amount });
        });
        (S.missionClaimed || []).forEach(function (claimed, i) {
            if (!claimed && S.missionDone && S.missionDone.slice(i * 5, i * 5 + 5).every(Boolean)) {
                enqueueNotification("missionReward", { page: i + 1, amount: Math.round(20 * Math.pow(1.2, i)) });
            }
        });
        renderNotifications();
    }

    function renderNotifications() {
        var stack = $("notification-stack");
        if (!stack) return;
        stack.innerHTML = "";
        stack.style.display = gameStarted ? "flex" : "none";
        positionNotifications();

        var now = Date.now();

        notificationQueue.forEach(function (item, index) {
            var card = document.createElement("div");
            var isActive = (index === 0 && (item.type === "reward" || item.type === "missionReward"));
            
            // クラスの組み立て
            var cls = "game-toast";
            if (isActive) cls += " is-active";
            if (item.claimed) cls += " is-claimed";
            if (item.leaving) cls += " is-leaving";
            card.className = cls;

            // ★ここにあった card.style.animationDelay の処理を削除しました！
            // （バーのほうだけに animationDelay をかけるので、クリック時のアニメーションを邪魔しません）

            if (item.type === "reward") {
                card.innerHTML = "<span class='toast-title'>魔法産業協会からの資金提供 / Lv." + Number(item.data.level) + "</span><span class='toast-amount'>+" + Number(item.data.amount).toLocaleString() + "G</span><span class='toast-hint'>クリックして受け取る</span>";
            } else if (item.type === "missionReward") {
                card.innerHTML = "<span class='toast-title'>初心者ミッション達成 / " + Number(item.data.page) + "ページ</span><span class='toast-amount'>+" + Number(item.data.amount).toLocaleString() + "G</span><span class='toast-hint'>クリックして受け取る</span>";
            } else {
                card.innerHTML = "<span class='toast-title'>" + String(item.data.title || "通知") + "</span><span>" + String(item.data.message || "") + "</span>";
                
                // 時間制限通知("timed")なら残り時間バーを追加
                if (item.type === "timed" && item.duration > 0) {
                    var bar = document.createElement("div");
                    bar.className = "toast-timer-bar";
                    var elapsedBar = Math.max(0, now - (item.createdAt || now));
                    bar.style.animationDuration = item.duration + "ms";
                    bar.style.animationDelay = "-" + elapsedBar + "ms";
                    card.appendChild(bar);
                }
            }

            if (isActive) {
                card.tabIndex = 0;
                card.setAttribute("role", "button");
                card.addEventListener("pointerdown", function () { claimRewardNotification(item); });
                card.addEventListener("keydown", function (e) {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        claimRewardNotification(item);
                    }
                });
            }
            stack.appendChild(card);
        });
    }



    function positionNotifications() {
        var stack = $("notification-stack"), panel = $("level-panel");
        if (!stack || !panel) return;
        var r = panel.getBoundingClientRect();
        stack.style.top = (r.bottom + 8) + "px";
        stack.style.right = Math.max(8, window.innerWidth - r.right) + "px";
    }
    window.addEventListener("resize", positionNotifications, { passive: true });

    function claimRewardNotification(item){
        if(notificationQueue[0]!==item||item.claimed||(item.type!=="reward"&&item.type!=="missionReward"))return;
        item.claimed=true;var card=$("notification-stack").firstElementChild;if(card)card.classList.add("is-claimed");
        playSfx("依頼達成用.mp3");playSfx("決定音.mp3");
        setTimeout(function(){
            if(notificationQueue[0]!==item)return;
            S.g+=Number(item.data.amount)||0;
            if(item.type==="reward"){
                S.pendingLevelRewards=(S.pendingLevelRewards||[]).filter(function(r){return Number(r.level)!==Number(item.data.level);});
            }else if(item.type==="missionReward"){
                S.missionClaimed[item.data.page-1]=true;
                renderMissionView();
            }
            notificationQueue.shift();save();bar();renderNotifications();
        },240);
    }

    function init(difficulty) {
        var initialDifficulty = difficulty || (S && DIFFICULTIES[S.difficulty] ? S.difficulty : "normal");
        var INIT = D.INITIAL_STATE;
        S = {
            g: INIT.g,
            bottles: INIT.bottles,
            water: INIT.water,
            waterMax: INIT.waterMax,
            pick: INIT.pick,
            cap: INIT.cap,
            stack: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            m: [mk("brew", 1)],

            month: 1,
            t: 0,
            e: 0,

            // プレイヤーレベル・売上進捗・難易度
            level: 1,
            levelProgress: 0,
            nextLevelGoal: INIT.nextLevelGoal,
            lifetimeSales: 0,
            pendingLevelRewards: [],
            difficulty: initialDifficulty,

            // 月次会計用データ
            rev: 0,          // ポーション売上
            assetRev: 0,     // 機械・素材の売却収入
            made: 0,         // 生産数
            monthStart: INIT.g,  // 月初所持金（初期所持金と同じにする）

            // 月次集計の基準値
            baseRev: 0,
            baseAssetRev: 0,
            baseMade: 0,
            baseE: 0,

            neg: 0,
            paused: false,
            over: false,
            rep: null,
            missionDone: Array(25).fill(false),
            missionClaimed: Array(5).fill(false),
            achievements: Array(36).fill(false),
            lifetimeMade: 0,
            bottlesPurchased: 0,
            specialMade: 0,
            salesSinceUpdate: 0,
            machinesPurchasedSinceUpdate: 0,
            achievementStartMonth: 1,
            alchemistTalkCount: 0,
            grimoires: [0,0,0,0,0,0,0], recipes: Array(10).fill(false),
            storedElectricity: 0, useStoredElectricity: false,
            mineSoftVer: 0,
            cmdHistory: []
        };
        cmdHistoryIdx = -1; // ← `};` のすぐ下にこれも足しておくと完璧！
        notificationQueue = [];
        if (typeof _dispG !== "undefined") { _dispG = null; _lastTargetG = null; }
        if (typeof _prevDisplayLevel !== "undefined") _prevDisplayLevel = null;
        renderNotifications();
        syncAchievementsFromSystem();
    }
    function mk(t, n) { return { id: TN[t] + n, type: t, lv: 1, on: false, tm: 0, mat: -1, n: 0, matA: -1, nA: 0, matB: -1, nB: 0, w: 0, runs: 0, tgt: "", flt: -1, fltA: -1, fltB: -1, turn: 0, g: 0, nx: 0 } }
    function nextId(t) { var max = 0, prefix = TN[t]; S.m.forEach(function (m) { if (m.type === t) { var suffix = m.id.slice(prefix.length), n = Number(suffix); if (suffix && isFinite(n)) max = Math.max(max, n) } }); return max + 1 }
    function addMachine(t) { var m=mk(t, nextId(t)); if(t==="generator"){m.genFuelTime=0;m.genWait=0;} S.m.push(m) }
    function load(slot) {
        var targetSlot = (slot >= 1 && slot <= SLOT_COUNT) ? slot : currentSlot;
        currentSlot = targetSlot;
        try {
            var v = JSON.parse(localStorage.getItem(getSlotKey(targetSlot)));


            if (v && v.m) {
                S = v;

                // 旧セーブには月次会計用の項目がないため、
                // ロード時点を新しい会計基準にする。
                while (S.stack.length < 12) S.stack.push(0);
                if (S.waterMax == null) S.waterMax = 30;
                if (!Array.isArray(S.grimoires)) S.grimoires = [0,0,0,0,0,0,0];
                while (S.grimoires.length < 7) S.grimoires.push(0);
                if (!Array.isArray(S.recipes)) S.recipes = Array(10).fill(false);
                while (S.recipes.length < 10) S.recipes.push(false);
                if (S.storedElectricity == null) S.storedElectricity = 0;
                if (S.useStoredElectricity == null) S.useStoredElectricity = false;
                S.m.forEach(function(m){ if(m.type === "generator"){ if(m.genFuelTime == null)m.genFuelTime=0; if(m.genWait == null)m.genWait=0; } });
                if (S.monthStart == null) {
                    S.monthStart = S.g;
                    S.baseRev = S.rev || 0;
                    S.baseAssetRev = S.assetRev || 0;
                    S.baseMade = S.made || 0;
                    S.baseE = S.e || 0;
                }

                if (S.assetRev == null) S.assetRev = 0;
                if (S.baseRev == null) S.baseRev = 0;
                if (S.baseAssetRev == null) S.baseAssetRev = 0;
                if (S.baseMade == null) S.baseMade = 0;
                if (S.baseE == null) S.baseE = 0;

                // 既存セーブとの互換性：追加項目がないデータは初期値で補完する。
                if (S.level == null) S.level = 1;
                if (S.levelProgress == null) S.levelProgress = 0;
                if (S.nextLevelGoal == null) S.nextLevelGoal = 120;
                if (S.lifetimeSales == null) S.lifetimeSales = 0;
                if (!Array.isArray(S.pendingLevelRewards)) S.pendingLevelRewards = [];
                if (S.difficulty == null || !DIFFICULTIES[S.difficulty]) S.difficulty = "normal";

                // 追加機能のデータを初期化し、既存セーブとの互換性を保つ。
                if (!Array.isArray(S.missionDone)) S.missionDone = Array(25).fill(false);
                while (S.missionDone.length < 25) S.missionDone.push(false);
                if (!Array.isArray(S.missionClaimed)) S.missionClaimed = Array(5).fill(false);
                while (S.missionClaimed.length < 5) S.missionClaimed.push(false);
                if (!Array.isArray(S.achievements)) S.achievements = Array(36).fill(false);
                while (S.achievements.length < 36) S.achievements.push(false);
                if (S.lifetimeMade == null) S.lifetimeMade = 0;
                if (S.bottlesPurchased == null) S.bottlesPurchased = 0;
                if (S.specialMade == null) S.specialMade = 0;
                if (S.salesSinceUpdate == null) S.salesSinceUpdate = 0;
                if (S.machinesPurchasedSinceUpdate == null) S.machinesPurchasedSinceUpdate = 0;
                if (S.achievementStartMonth == null) S.achievementStartMonth = Math.max(1, Number(S.month) || 1);
                if (S.mineSoftVer == null) S.mineSoftVer = 0;
                if (!Array.isArray(S.cmdHistory)) S.cmdHistory = [];
                cmdHistoryIdx = -1; // ロード時に履歴カーソル位置をリセット


                // 旧形式の月次報告書を新しい表示形式に変換する。
                if (S.rep && S.rep.beforeBill == null) {
                    var oldRep = S.rep;
                    var oldBill = oldRep.bill || 0;
                    var oldBeforeBill = S.g + oldBill;

                    S.rep = {
                        month: oldRep.month || S.month,
                        made: oldRep.made || 0,
                        monthStart: oldBeforeBill - (oldRep.rev || 0),
                        rev: oldRep.rev || 0,
                        assetRev: 0,
                        expenses: 0,
                        e: oldRep.e || 0,
                        bill: oldBill,
                        net: oldRep.net || 0,
                        beforeBill: oldBeforeBill,
                        afterBill: S.g,
                        subsidy: 0,
                        g: S.g,
                        neg: oldRep.neg || S.neg,
                        difficulty: "normal",
                        divisor: 10
                    };
                }

                // 既存の機械データ補完処理
                S.m.forEach(function (m) {

                    if (m.type === "move" && m.fltA == null) {
                        m.fltA = m.flt;
                    }

                    if (m.type === "move" && m.flt == null) {
                        m.flt = m.fltA;
                    }

                    if (m.type === "specialMove") {
                        if (m.fltA == null) m.fltA = -1;
                        if (m.fltB == null) m.fltB = -1;
                        if (m.turn == null) m.turn = 0;
                    }

                    if (m.type === "specialBrew") {
                        if (m.matA == null) {
                            m.matA = m.mat == null ? -1 : m.mat;
                            m.nA = m.n || 0;
                        }

                        if (m.matB == null) m.matB = -1;
                        if (m.nB == null) m.nB = 0;
                    }

                });

                // ▼ ロード直後に共通実績を同期＆累計基準値を初期化
                syncAchievementsFromSystem();
                if (S._syncedLifetimeMade == null) S._syncedLifetimeMade = Number(S.lifetimeMade) || 0;
                if (S._syncedLifetimeSales == null) S._syncedLifetimeSales = Number(S.lifetimeSales) || 0;

            } else {
                init();
            }

        } catch (e) {
            init();
        }
    }

    // ------------------------------------------------------------
    // 06 共通保存データ：3枠管理、旧データ移行、全枠共通実績・長期目標
    // ------------------------------------------------------------
    // === 3枠セーブスロット・共通実績・長期目標システム ===
    var SYSTEM_KEY = D.SYSTEM_KEY;
    var SLOT_COUNT = D.SLOT_COUNT;
    var currentSlot = 1;
    var slotSelectMode = "new"; // "new" または "continue"
    var pendingTargetSlot = 1;
    var activeRecordsTab = "longterm";

    // 長期目標の定義（全セーブ枠共通）
    var longTermDefinitions = D.longTermDefinitions;


    function getSlotKey(slot) {
        return KEY + "_slot_" + slot;
    }

    function loadSystemData() {
        var def = {
            achievements: Array(36).fill(false),
            claimedAchievements: Array(36).fill(false), // ★追加：実績ルビー受取済み
            unlockedRecipes: Array(10).fill(false),
            claimedRecipes: Array(10).fill(false),      // ★追加：レシピルビー受取済み
            totalMadeAllSlots: 0,
            totalSalesAllSlots: 0,
            bestEarlySales: 0,
            ruby: 0,
            longTermDone: {},
            claimedLongTerm: {},                        // ★追加：長期目標ルビー受取済み
            lastSlot: 1
        };
        try {
            var raw = JSON.parse(localStorage.getItem(SYSTEM_KEY));
            if (raw && typeof raw === "object") {
                if (Array.isArray(raw.achievements)) {
                    for (var i = 0; i < 36; i++) def.achievements[i] = !!raw.achievements[i];
                }
                if (Array.isArray(raw.claimedAchievements)) {
                    for (var i2 = 0; i2 < 36; i2++) def.claimedAchievements[i2] = !!raw.claimedAchievements[i2];
                }
                if (Array.isArray(raw.unlockedRecipes)) {
                    for (var j = 0; j < 10; j++) def.unlockedRecipes[j] = !!raw.unlockedRecipes[j];
                }
                if (Array.isArray(raw.claimedRecipes)) {
                    for (var j2 = 0; j2 < 10; j2++) def.claimedRecipes[j2] = !!raw.claimedRecipes[j2];
                }
                if (isFinite(raw.totalMadeAllSlots)) def.totalMadeAllSlots = Math.max(0, Number(raw.totalMadeAllSlots));
                if (isFinite(raw.totalSalesAllSlots)) def.totalSalesAllSlots = Math.max(0, Number(raw.totalSalesAllSlots));
                if (isFinite(raw.bestEarlySales)) def.bestEarlySales = Math.max(0, Number(raw.bestEarlySales));
                if (isFinite(raw.ruby)) def.ruby = Math.max(0, Number(raw.ruby));
                if (raw.longTermDone && typeof raw.longTermDone === "object") def.longTermDone = raw.longTermDone;
                if (raw.claimedLongTerm && typeof raw.claimedLongTerm === "object") def.claimedLongTerm = raw.claimedLongTerm;
                if (raw.lastSlot >= 1 && raw.lastSlot <= SLOT_COUNT) def.lastSlot = Number(raw.lastSlot);
            }
        } catch (e) {}
        return def;
    }



    function saveSystemData(sys) {
        try {
            localStorage.setItem(SYSTEM_KEY, JSON.stringify(sys));
        } catch (e) {}
    }

    // 旧1枠セーブ(KEY)が存在する場合、初回だけスロット1＆共通データへ自動移行
    function migrateLegacySaveIfNeeded() {
        try {
            var legacyRaw = localStorage.getItem(KEY);
            if (!legacyRaw || localStorage.getItem(getSlotKey(1))) return;
            var legacyData = JSON.parse(legacyRaw);
            if (legacyData && Array.isArray(legacyData.m)) {
                legacyData.savedAt = legacyData.savedAt || Date.now();
                localStorage.setItem(getSlotKey(1), JSON.stringify(legacyData));
                var sys = loadSystemData();
                if (Array.isArray(legacyData.achievements)) {
                    for (var i = 0; i < 36; i++) {
                        if (legacyData.achievements[i]) sys.achievements[i] = true;
                    }
                }
                sys.totalMadeAllSlots = Math.max(sys.totalMadeAllSlots, Number(legacyData.lifetimeMade) || 0);
                sys.totalSalesAllSlots = Math.max(sys.totalSalesAllSlots, Number(legacyData.lifetimeSales) || 0);
                saveSystemData(sys);
            }
        } catch (e) {}
    }

    // 共通実績を現在の S.achievements に同期
    function syncAchievementsFromSystem() {
        if (!S) return;
        var sys = loadSystemData();
        if (!Array.isArray(S.achievements)) S.achievements = Array(36).fill(false);
        for (var i = 0; i < 36; i++) {
            if (sys.achievements[i]) S.achievements[i] = true;
        }
    }

    // プレイ中の増加分を全スロット累計へ反映＆長期目標の判定
    function updateSystemProgressAndGoals() {
        if (!S) return;
        var sys = loadSystemData(), changed = false;

        // スロットごとの前回記録との差分を全スロット累計へ加算
        var curMade = Math.max(0, Number(S.lifetimeMade) || 0);
        var prevMade = Math.max(0, Number(S._syncedLifetimeMade) || 0);
        if (curMade > prevMade) { sys.totalMadeAllSlots += (curMade - prevMade); changed = true; }
        S._syncedLifetimeMade = curMade;

        var curSales = Math.max(0, Number(S.lifetimeSales) || 0);
        var prevSales = Math.max(0, Number(S._syncedLifetimeSales) || 0);
        if (curSales > prevSales) { sys.totalSalesAllSlots += (curSales - prevSales); changed = true; }
        S._syncedLifetimeSales = curSales;

        // 実績の同期（S -> sys）
        if (Array.isArray(S.achievements)) {
            for (var i = 0; i < 36; i++) {
                if (S.achievements[i] && !sys.achievements[i]) { sys.achievements[i] = true; changed = true; }
            }
        }

// レシピ解放記録の同期（S -> sys：一度解放したレシピは全枠共通図鑑に永久保存）
        if (Array.isArray(S.recipes)) {
            for (var r = 0; r < 10; r++) {
                if (S.recipes[r] && !sys.unlockedRecipes[r]) { sys.unlockedRecipes[r] = true; changed = true; }
            }
        }

        // 条件達成型フラグの判定（Hard 12ヶ月目到達）
        if (S.difficulty === "hard" && (Number(S.month) || 1) >= 12 && !sys.longTermDone.hard_12) { 
            sys.longTermDone.hard_12 = true; 
            changed = true; 
        }
        
        // 【修正】「超特急の成長」の自己ベスト記録＆判定（最初の3ヶ月以内の最高売上をsysに永久保存）
        if ((Number(S.month) || 1) <= 3) {
            var currentEarlySales = Number(S.lifetimeSales) || 0;
            if (currentEarlySales > (sys.bestEarlySales || 0)) {
                sys.bestEarlySales = currentEarlySales;
                changed = true;
            }
        }
        // ★ 5000 → 4500 に変更（データ定義の target と一致させる）
        if ((sys.bestEarlySales || 0) >= 4500 && !sys.longTermDone.first_5000g) {
            sys.longTermDone.first_5000g = true;
            changed = true;
        }

        // 【修正】「極限の賢者工房」の判定（S.hasCustomNamedPotion も許可する）
        var hasSpecialPotion = !!S.hasCustomNamedPotion || (Array.isArray(S.recipes) && S.recipes.some(Boolean));

        if (S.difficulty === "veryHard" && (S.consecutiveProfitMonths || 0) >= 3 && hasSpecialPotion && !sys.longTermDone.vhard_master) {
            sys.longTermDone.vhard_master = true;
            changed = true;
        }


        // 全長期目標の達成チェック＆新規達成通知
        var talks = typeof getAlchemistTalkCount === "function" ? getAlchemistTalkCount() : 0;
        var achCount = sys.achievements.filter(Boolean).length;
        var recipeCount = sys.unlockedRecipes.filter(Boolean).length;

        longTermDefinitions.forEach(function (g) {
            if (sys.longTermDone[g.id]) return;
            var achieved = false;
            
            // 目標のタイプごとに達成判定をまとめる
            if (g.type === "totalMade") {
                achieved = sys.totalMadeAllSlots >= g.target;
            } else if (g.type === "totalSales") {
                achieved = sys.totalSalesAllSlots >= g.target;
            } else if (g.type === "talks") {
                achieved = talks >= g.target;
            } else if (g.type === "achCount") {
                achieved = achCount >= g.target;
            } else if (g.type === "recipeCount") {
                achieved = recipeCount >= g.target;
            } else if (g.type === "earlySales" || g.type === "flag") {
                // フラグ系の目標は、上で個別に `sys.longTermDone[g.id] = true` が立っているかどうかを判定する
                achieved = !!sys.longTermDone[g.id];
            }

            if (achieved) {
                sys.longTermDone[g.id] = true;
                changed = true;
                if (typeof enqueueNotification === "function") {
                    enqueueNotification("timed", { title: "長期目標達成：" + g.title, message: g.desc, duration: 5500 });
                }
            }
        });

        if (changed) saveSystemData(sys);
        if (typeof updateContinueButton === "function") updateContinueButton();
    }

    // 各スロットの概要を取得
    function getSlotSummary(slot) {
        try {
            var data = JSON.parse(localStorage.getItem(getSlotKey(slot)));
            if (!data || !Array.isArray(data.m)) return null;
            return {
                slot: slot,
                difficulty: data.difficulty && DIFFICULTIES[data.difficulty] ? data.difficulty : "normal",
                month: Math.max(1, Number(data.month) || 1),
                g: Math.round(Number(data.g) || 0),
                savedAt: data.savedAt || null
            };
        } catch (e) {
            return null;
        }
    }

    function formatSavedDate(ts) {
        if (!ts) return "日時不明";
        var d = new Date(ts);
        if (isNaN(d.getTime())) return "日時不明";
        var pad = function (n) { return (n < 10 ? "0" : "") + n; };
        return d.getFullYear() + "/" + pad(d.getMonth() + 1) + "/" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
    }


    // セーブ失敗はターミナルへ通知し、同じ失敗が続く間は通知を重複させない。
    var _saveWarning = false;
    function save(slotOverride) {
        var targetSlot = (slotOverride >= 1 && slotOverride <= SLOT_COUNT) ? slotOverride : currentSlot;
        currentSlot = targetSlot;
        try {
            updateSystemProgressAndGoals();
            S.savedAt = Date.now();
            localStorage.setItem(getSlotKey(targetSlot), JSON.stringify(S));
            var sys = loadSystemData();
            sys.lastSlot = targetSlot;
            saveSystemData(sys);
            if (_saveWarning) {
                _saveWarning = false;
                out("セーブが再開されました。スロット " + targetSlot + " に保存しました。", "s");
            }
        } catch (e) {
            if (!_saveWarning) {
                _saveWarning = true;
                out("警告：セーブに失敗しました。ブラウザの保存領域を確認してください。ゲームの進行は継続しますが、最新の状態が保存されていない可能性があります。", "w");
            }
        }
    }


    // ------------------------------------------------------------
    // 07 計算ヘルパー：素材総数、機械検索、電力・動作間隔、ゲーム内時刻
    // ------------------------------------------------------------
    // 【4】素材合計・機械検索・電力計算・ゲーム内時計
    function tot() { return S.stack.reduce(function (a, b) { return a + b }, 0) }
    function find(id) { return S.m.find(function (m) { return m.id === id }) }
    // P0は電力消費の基準値。未登録の機械タイプは1E/秒として計算する。
    var P0 = { bottle: 3, pump: 0.5, gmine: 1, specialBrew: 1, specialMove: 1 };
    function pw(m) {
        if (m.type === "generator") return 0;
        var raw = (P0[m.type] || 1) * Math.pow(1.04, Math.max(0, m.lv - 1));
        // ★ここに [3]（電気の魔導書）を指定！
        var grimElec = (S && Array.isArray(S.grimoires)) ? (S.grimoires[3] || 0) : 0;
        var reduction = Math.pow(0.985, grimElec);
        return Math.round(raw * reduction * 100) / 100;
    }

    function iv(m) {
        // ★ここに [0]（効率化の魔導書）を指定！
        var grimLv = (S && Array.isArray(S.grimoires)) ? (S.grimoires[0] || 0) : 0;
        var grimMult = Math.pow(0.97, grimLv);

        if (m.type === "generator") return Math.max(0.1, 1 * grimMult);
        if (m.type === "gmine") {
            if (!m.nx) m.nx = 1 + Math.random() * (Math.max(1, 20 - (m.lv - 1) * 0.4) - 1);
            return Math.max(0.1, m.nx * grimMult);
        }
        var baseIv = BASE[m.type] * Math.pow(0.95, Math.max(0, m.lv - 1));
        return Math.max(0.1, baseIv * grimMult);
    }

    function formatSeconds(value) { return Number(value.toFixed(2)).toString(); }

    function intervalInfo(m) {
        // ★ここにも [0]（効率化の魔導書）を指定！
        var grimLv = (S && Array.isArray(S.grimoires)) ? (S.grimoires[0] || 0) : 0;
        var grimMult = Math.pow(0.97, grimLv);

        if (m.type === "gmine") return "採掘間隔: 1〜" + formatSeconds(Math.max(1, 20 - (m.lv - 1) * 0.4) * grimMult) + "秒（ランダム）";
        var label = (m.type === "move" || m.type === "specialMove") ? "運搬間隔" : m.type === "well" ? "補充間隔" : m.type === "pump" ? "汲み上げ間隔" : m.type === "mine" ? "採掘間隔" : m.type === "bottle" ? "生成間隔" : "生産間隔";
        var dispIv = BASE[m.type] * Math.pow(0.95, Math.max(0, m.lv - 1)) * grimMult;
        return label + ": " + formatSeconds(dispIv) + "秒";
    }

    function rate() { return Math.round(S.m.reduce(function (a, m) { return a + (m.on ? pw(m) : 0) }, 0) * 100) / 100 }
    function clock() { var d = Math.floor(S.t / DAY) + 1, h = (S.t % DAY) / DAY * 24; return S.month + "月目" + d + "日 " + pad(Math.floor(h)) + ":" + pad(Math.floor((h % 1) * 60)) }
    function pad(n) { return (n < 10 ? "0" : "") + n }
    // ------------------------------------------------------------
    // 08 素材管理：ターミナル出力、素材抽選、所持枠への追加、素材名検索
    // ------------------------------------------------------------
    // 【5】ターミナル出力・素材抽選・スタック追加・素材検索
    function out(t, cls) { var l = $("term"), d = document.createElement("div"); if (cls) d.className = cls; d.textContent = t; l.appendChild(d); while (l.children.length > 300) l.removeChild(l.firstChild); l.scrollTop = 1e9 }

    function roll() {
        // ★ツルハシLv5以上で電照石（i:11）を抽選（Lv5で1%、以降Lvごとに+0.2%、魔導書補正あり、上限25%）
        var electricChance = S.pick >= 5
            ? (0.01 + Math.max(0, S.pick - 5) * 0.002 + (S.grimoires ? (S.grimoires[5] || 0) * 0.001 : 0))
            : 0;
        if (Math.random() < Math.min(0.25, electricChance)) return { i: 11, n: 1 };

        // ガラス片（i:10）の抽選（8%）
        if (Math.random() < 0.04) return { i: 10, n: 1 };

        // 通常素材（0〜9）の解放レベル設定（Lv.15で全解放）
        var UNLOCK_LV =[1, 2, 3, 4, 6, 8, 10, 12, 14, 15];
        // 元の重み倍率0.5を0.42に下げ、上位鉱石ほどシビアに出にくく調整
        var f = 0.42 * (1 + 0.11 * (S.pick - 1)), w = [], s = 0, i, r;
        for (i = 0; i < 10; i++) {
            // 解放レベル未満の鉱石は重み0（抽選除外）
            w[i] = (S.pick >= UNLOCK_LV[i]) ? Math.pow(f, i) : 0;
            s += w[i];
        }
        r = Math.random() * s;
        for (i = 0; i < 10; i++) {
            if (w[i] <= 0) continue;
            r -= w[i];
            if (r <= 0) break;
        }

        // 魔導書による追加個数ボーナス
        var techLv = S.grimoires ? S.grimoires[1] || 0 : 0, totalPct = 0;
        for (var z = 0; z < techLv; z++) totalPct += techLv - z;
        totalPct = Math.min(95, totalPct);
        var draw = Math.random() * 100, cumulative = 0, extra = 0;
        for (var z = 0; z < techLv; z++) {
            var chance = (techLv - z) * (totalPct / (techLv * (techLv + 1) / 2));
            cumulative += chance;
            if (draw < cumulative) {
                extra = z + 1;
                break;
            }
        }
        return { i: Math.min(i, 9), n: extra ? 2 + extra : (Math.random() < 0.2 ? 2 : 1) };
    }

    // スタック上限を超えた分は追加せず、実際に追加できた個数を返す。
    function addStack(i, n) { var k = Math.min(n, S.cap - tot()); if (k > 0) S.stack[i] += k; return k }
    function matIdx(x) { if (x == null) return -1; if (/^\d+$/.test(x)) { var n = +x - 1; return n >= 0 && n < 12 ? n : -1 } for (var i = 0; i < 12; i++)if (MAT[i] === x || MAT[i].indexOf(x) >= 0) return i; return -1 }

    // ------------------------------------------------------------
    // 09 自動動作：システムログ、警告、機械タイプごとの生産・運搬処理
    // ------------------------------------------------------------
    // 【6】システムログ・警告・機械ごとの自動動作
    function slog(t, cls) { var l = $("slog"), near = l.scrollHeight - l.scrollTop - l.clientHeight < 40, d = document.createElement("div"); if (cls) d.className = cls; d.textContent = "[" + clock().replace(/^\d+月目/, "") + "] " + t; l.appendChild(d); while (l.children.length > 120) l.removeChild(l.firstChild); if (near) l.scrollTop = 1e9; playSfx("ログ用音.mp3"); }
    function why(m, s) { if (m.warn !== s) { m.warn = s; slog(m.id + ": " + s, "w") } }
// 特別調合機の投入先を素材の種類から決める。既存スロットとの一致を空きスロットより優先する。
    function specialSlot(t, material) {
        if (t.matA >= 0 && t.matA === material) return 0;
        if (t.matB >= 0 && t.matB === material) return 1;
        if (t.matA < 0 && t.matB < 0) return 0;
        if (t.matA < 0) return 0;
        if (t.matB < 0) return 1;
        return -1;
    }
    // actは稼働タイミングごとに呼ばれ、機械タイプ別に実際の生産・運搬を行う。
    function act(m) {
        var t, p, r, k, idx;
        if ((m.type === "move" || m.type === "specialMove") && (t=find(m.tgt)) && t.type === "generator") { var candidates=m.type==="move"?[m.fltA==null?m.flt:m.fltA]:[m.fltA,m.fltB]; var chosen=candidates.find(function(v){return v===11&&S.stack[11]>0;}); if(chosen==null)return why(m,"電照石がありません"); S.stack[11]--; t.genFuelTime=(t.genFuelTime||0)+generatorFuelDuration(t); t.genWait=GENERATOR_CONFIG.graceSeconds; t.on=true; t.warn=""; m.warn=""; slog(m.id+"が電照石を発電機へ搬送しました。","g"); return; }
        if (m.type === "generator") { var genStep=iv(m); if((m.genFuelTime||0)>0){var activeFraction=Math.min(1,m.genFuelTime/genStep);S.storedElectricity=(S.storedElectricity||0)+generatorOutput(m)*activeFraction;m.genFuelTime=Math.max(0,m.genFuelTime-genStep);if(m.genFuelTime<=0){m.genWait=GENERATOR_CONFIG.graceSeconds;m.warn="燃料待機";slog(m.id+"の燃料が切れました。10秒間、燃料投入を待ちます。","w");}}else{if(!m.warn)m.warn="燃料待機";m.genWait=Math.max(0,(m.genWait||GENERATOR_CONFIG.graceSeconds)-genStep);if(m.genWait<=0){m.on=false;m.warn="燃料切れ";slog(m.id+"が燃料切れで停止しました。","w");}} return; }
        if (m.type === "brew") {
            if (m.mat < 0 || m.n <= 0) return why(m, "素材がありません"), playSfx("なくなる！.mp3"); if (m.runs <= 0) { if (m.w > 0) { m.w--; m.runs = 5 } else return why(m, "魔水がありません"),playSfx("なくなる！.mp3") } if (S.bottles <= 0) return why(m, "空瓶がありません"),playSfx("なくなる！.mp3");
            m.warn = ""; S.bottles--; m.n--; m.runs--; p = Math.ceil(PRICE[m.mat] * Math.pow(1.02,S.grimoires[2]||0)); S.g += p; recordSale(p); S.rev += p; S.made++; slog(m.id + "が" + MAT[m.mat] + "ポーションを製造した。(+" + p + "G)", "g");
            if (m.n <= 0) { m.mat = -1; m.warn = "素材がありません"; slog(m.id + "の素材がなくなった。", "w"); playSfx("なくなる！.mp3"); }
            } else if (m.type === "specialBrew") {
            if (m.matA < 0 || m.nA <= 0 || m.matB < 0 || m.nB <= 0) return why(m, "素材A・Bがそろっていません");
            if (m.runs <= 0) { if (m.w > 0) { m.w--; m.runs = 5 } else return why(m, "魔水がありません"),playSfx("なくなる！.mp3"); }
            if (S.bottles <= 0) return why(m, "空瓶がありません"),playSfx("なくなる！.mp3");
            var recipeIndex=recipeFor(m.matA,m.matB);
            if(recipeIndex>=7 && (S.level||1)>=15 && !S.recipes[recipeIndex]){S.recipes[recipeIndex]=true;out("◆ 自力でレシピを発見！："+RECIPE_DATA[recipeIndex].name+"\n"+MAT[m.matA]+"＋"+MAT[m.matB]+"の組み合わせを記録しました。","g");}
            var known=recipeIndex>=0&&!!S.recipes[recipeIndex];
            
            // 【追加】特別調合でレシピ（固有名付きポーションなど）を製造した瞬間にフラグを立てる！
            if (known) {
                S.hasCustomNamedPotion = true;
                if (typeof updateSystemProgressAndGoals === "function") updateSystemProgressAndGoals(); // ★この1行を追加！
            }

            m.warn = ""; S.bottles--; m.nA--; m.nB--; m.runs--;

            var basePrice=Math.ceil((PRICE[m.matA]+PRICE[m.matB])*(known?3:1.5));
            p=Math.ceil(basePrice*Math.pow(1.02,S.grimoires[2]||0)*(known?Math.pow(1.12,S.grimoires[6]||0):1));
            S.g += p; recordSale(p); S.rev += p; S.made++;
            slog(m.id+"が"+(known?RECIPE_DATA[recipeIndex].name:"通常ポーション")+"を製造した。("+MAT[m.matA]+"＋"+MAT[m.matB]+" / +"+p+"G)","g");
            if (m.nA <= 0) { m.nA = 0; m.matA = -1 } if (m.nB <= 0) { m.nB = 0; m.matB = -1 }
        } else if (m.type === "move" || m.type === "specialMove") {
            t = find(m.tgt); if (!t || ["brew","specialBrew","bottle"].indexOf(t.type) < 0) return why(m, "接続先がありません"),playSfx("なくなる！.mp3");
            var choices = m.type === "move" ? [m.fltA == null ? m.flt : m.fltA] : [m.fltA, m.fltB];
            if (m.type === "specialMove" && choices[0] < 0 && choices[1] < 0) return why(m, "運ぶ素材A・Bが未設定です");
            if (m.type === "move" && choices[0] < 0) return why(m, "運ぶ素材が未設定です");
            function canMove(material) {
                if (material < 0 || S.stack[material] <= 0) return false;
                if (t.type === "bottle") return material === 10 && t.g < 50;
                if (material >= 10) return false;
                if (t.type === "brew") return t.n < 50 && (t.mat < 0 || t.mat === material);
                if (t.type === "specialBrew") { var destSlot = specialSlot(t, material); return destSlot === 0 ? t.nA < 50 : (destSlot === 1 ? t.nB < 50 : false) }
                return false;
            }
            if (m.type === "specialMove") { var first = m.turn === 1 ? 1 : 0, second = 1 - first; idx = canMove(choices[first]) ? first : (canMove(choices[second]) ? second : -1); if (idx < 0) return why(m, "A・Bどちらも搬送できません"); m.turn = idx; }
            else { idx = 0; if (!canMove(choices[0])) return why(m, choices[0] === 10 && t.type !== "bottle" ? "ガラス片は調合機械に入れられません" : "素材を搬送できません") }
            var material = choices[idx];
            if (t.type === "bottle") t.g++;
            else if (t.type === "brew") { t.mat = material; t.n++ }
            else { var destSlot = specialSlot(t, material); if (destSlot === 0) { t.matA = material; t.nA++ } else { t.matB = material; t.nB++ } }
            S.stack[material]--; m.warn = "";
        } else if (m.type === "well") { t = find(m.tgt); if (!t || (t.type !== "brew" && t.type !== "specialBrew")) return why(m, "接続先がありません"); if (t.w >= 10) return why(m, "接続先の魔水が満タンです"); if (S.water <= 0) return why(m, "手持ちの魔水がありません"); m.warn = ""; S.water--; t.w++; }
        else if (m.type === "mine") { if (tot() >= S.cap) return why(m, "スタックがいっぱいです"); m.warn = ""; r = roll(); k = addStack(r.i, r.n); if (k > 0) slog(m.id + "が" + MAT[r.i] + "を" + k + "個掘り出した。", "s") }
        else if (m.type === "bottle") { var glassLv=S.grimoires[4]||0, need=glassLv>=10?2:3; if (m.g < need) return why(m, "ガラス片が足りません("+need+"個必要)"); m.warn = ""; var consume=need; if(glassLv>0 && glassLv<10 && Math.random()<Math.min(0.9,glassLv*0.1)) consume=2; if(glassLv>=11 && Math.random()<Math.min(0.5,(glassLv-10)*0.1)) consume=1; m.g -= consume; S.bottles++; slog(m.id + "が空瓶を1つ作った。(ガラス片"+consume+"個消費 / 空瓶 " + S.bottles + ")", "g") }
        else if (m.type === "pump") { if (S.water >= (S.waterMax||30)) return why(m, "魔水が上限("+(S.waterMax||30)+"個)です"); m.warn = ""; S.water++; slog(m.id + "が魔水を1つくみ上げた。(所持 " + S.water + ")", "s") }
        else if (m.type === "gmine") { m.nx = 0; if (tot() >= S.cap) return why(m, "スタックがいっぱいです"); m.warn = ""; addStack(10, 1); slog(m.id + "がガラス片を1つ掘り出した。", "s") }
    }
    // ------------------------------------------------------------
    // 10 画面描画：機械の稼働状況と素材スタックを画面に反映
    // ------------------------------------------------------------
    // 【7】機械状況パネルと素材スタックの画面描画
    var _panelRenderSignature = null;
    function panel() {
        var root = $("pm");
        var machineState = S.m.map(function (m) {
            return [m.id,m.type,m.on?1:0,m.warn||"",m.lv,m.mat,m.n,m.w,m.runs,m.matA,m.nA,m.matB,m.nB,m.fltA,m.fltB,m.tgt||"",m.g,m.genFuelTime||0,m.genWait||0].join(",");
        }).join(";");
        var grimState = (S.grimoires || []).join(",");
        var signature = machineState + "|" + S.stack.join(",") + "|" + S.cap + "|" + S.bottles + "|" + S.water + "|" + grimState;
        if (_panelRenderSignature === signature) return;
        _panelRenderSignature = signature;
        var groups = {}, order = [], existing = {}, groupNames = D.GROUP_NAMES;
        // 既存のdetails要素を維持し、開閉中のDOMをタイマー更新で破棄しない。
        Array.prototype.forEach.call(root.querySelectorAll("details[data-type]"), function (el) { existing[el.getAttribute("data-type")] = el });
        S.m.forEach(function (m) {
            if (!groups[m.type]) groups[m.type] = [];
            groups[m.type].push(m)
        });
        order = Object.keys(TN).filter(function (type) { return !!groups[type] }).concat(Object.keys(groups).filter(function (type) { return !TN[type] }));

        // 所有機械がなくなった種類のグループだけを削除する。
        Object.keys(existing).forEach(function (type) {
            if (!groups[type]) { root.removeChild(existing[type]); delete existing[type] }
        });

        order.forEach(function (type) {
            var list = groups[type], name = groupNames[type] || TN[type] || type, details = existing[type], summary, title, count, body, rows = {}, rowOrder = [];
            if (!details) {
                details = document.createElement("details"); details.className = "mg"; details.setAttribute("data-type", type); details.open = true;
                summary = document.createElement("summary"); title = document.createElement("b"); count = document.createElement("span");
                summary.appendChild(title); summary.appendChild(count); body = document.createElement("div"); body.className = "mg-body";
                details.appendChild(summary); details.appendChild(body); root.appendChild(details);
                details._mgTitle = title; details._mgCount = count; details._mgBody = body;
                existing[type] = details;
            } else {
                summary = details.querySelector("summary");
                title = details._mgTitle || summary.querySelector("b");
                count = details._mgCount || summary.querySelector("span");
                body = details._mgBody || details.querySelector(".mg-body");
                details._mgTitle = title; details._mgCount = count; details._mgBody = body;
            }
            if (title.textContent !== name) title.textContent = name;
            if (count.textContent !== list.length + "台") count.textContent = list.length + "台";

            Array.prototype.forEach.call(body.querySelectorAll(".mr[data-machine-id]"), function (el) { rows[el.getAttribute("data-machine-id")] = el });
            list.forEach(function (m) {
                var row = rows[m.id], level, status, detail, st = !m.on ? "停止中" : (m.warn ? "待機中" : "稼働中"), cl = !m.on ? "s" : (m.warn ? "w" : "g"), d;
                d = m.type === "brew" ? (m.mat < 0 ? "素材なし" : MAT[m.mat] + "×" + m.n) + " / 魔水" + m.w + "個+残り" + m.runs + "回" : m.type === "specialBrew" ? "A:" + (m.matA < 0 ? "未設定" : MAT[m.matA] + "×" + m.nA) + " / B:" + (m.matB < 0 ? "未設定" : MAT[m.matB] + "×" + m.nB) + " / 魔水" + m.w + "個" : (m.type === "move" || m.type === "specialMove") ? (m.type === "move" ? (m.fltA < 0 ? "素材未設定" : MAT[m.fltA]) : "A:" + (m.fltA < 0 ? "未設定" : MAT[m.fltA]) + " B:" + (m.fltB < 0 ? "未設定" : MAT[m.fltB])) + " → " + (m.tgt || "未接続") : m.type === "well" ? "→ " + (m.tgt || "未接続") : m.type === "bottle" ? "ガラス片" + m.g + "個 → 空瓶" : m.type === "pump" ? "魔水を自動で汲む" : m.type === "gmine" ? "ガラス片を自動採掘" : m.type === "generator" ? "電照石で発電（" + formatSeconds(m.genFuelTime||0) + "秒分）" : "スタックへ自動採掘";
                if (m.on && m.warn) d += " / " + m.warn;
                d += " / " + intervalInfo(m);
                if (!row) {
                    row = document.createElement("div"); row.className = "mr"; row.setAttribute("data-machine-id", m.id);
                    var idNode = document.createElement("b"), statusNode = document.createElement("span"), br = document.createElement("br"), detailNode = document.createElement("span"), levelNode = document.createTextNode("");
                    row.appendChild(idNode); row.appendChild(levelNode); row.appendChild(statusNode); row.appendChild(br); row.appendChild(detailNode);
                    row._mgId = idNode; row._mgLevel = levelNode; row._mgStatus = statusNode; row._mgDetail = detailNode;
                    body.appendChild(row);
                }
                level = row._mgLevel; status = row._mgStatus; detail = row._mgDetail;
                if (row._mgId.textContent !== m.id) row._mgId.textContent = m.id;
                if (level.nodeValue !== " Lv" + m.lv + " ") level.nodeValue = " Lv" + m.lv + " ";
                if (status.textContent !== st) status.textContent = st;
                if (status.className !== cl) status.className = cl;
                if (detail.textContent !== d) detail.textContent = d;
                if (detail.className !== "s") detail.className = "s";
                rowOrder.push(row); delete rows[m.id];
            });
            // 売却・初期化などで消えた機械の行だけを削除する。
            Object.keys(rows).forEach(function (id) { body.removeChild(rows[id]) });
            // 機械の並び順が変わった場合に限り、既存行を並べ替える。
            var rowOrderChanged = body.children.length !== rowOrder.length;
            if (!rowOrderChanged) for (var ri = 0; ri < rowOrder.length; ri++) if (body.children[ri] !== rowOrder[ri]) { rowOrderChanged = true; break }
            if (rowOrderChanged) rowOrder.forEach(function (row) { body.appendChild(row) });
        });

        // グループの追加・削除などで順番が変わった場合だけDOMを並べ替える。
        var groupOrder = order.map(function (type) { return existing[type] }), groupOrderChanged = root.children.length !== groupOrder.length;
        if (!groupOrderChanged) for (var gi = 0; gi < groupOrder.length; gi++) if (root.children[gi] !== groupOrder[gi]) { groupOrderChanged = true; break }
        if (groupOrderChanged) groupOrder.forEach(function (el) { root.appendChild(el) });

        // 素材スタックは内容に変化があった場合だけ描画する。
        var stackHtml = "<div class='sg'>" + MAT.map(function (x, j) { return "<div class='sr'><span>" + (j < 10 ? "R" + (j + 1) + " " : "") + x + "</span><b>" + (S.stack[j]||0) + "</b></div>" }).join("") + "</div><div class='s'>合計 " + tot() + "/" + S.cap + " ・ 空瓶 " + S.bottles + " ・ 魔水 " + S.water + "/"+(S.waterMax||30)+"</div>";
        var stackRoot = $("ps-content");
        if (stackRoot._stackHtml !== stackHtml) { stackRoot.innerHTML = stackHtml; stackRoot._stackHtml = stackHtml }
    }
    // ------------------------------------------------------------
    // 11 時間進行：現在のゲーム時間・機械動作を進める tick
    // ------------------------------------------------------------
    // 月末をまたぐdtは月境界で分割し、前月分の機械稼働・電力だけを前月会計へ計上する。
    // 250msの呼び出し間隔と、タブ復帰時などのdt上限2秒は維持する。
    function tick(dt) {
        if (!gameStarted || S.paused || S.over) return;
        var remaining = Math.min(dt, 2);
        while (remaining > 0 && !S.paused && !S.over) {
            var untilMonthEnd = MONTH - S.t;
            if (untilMonthEnd <= 0) {
                endMonth();
                break;
            }
            var step = Math.min(remaining, untilMonthEnd);
            S.t += step;
            var r = 0;
            S.m.forEach(function (m) {
                if (!m.on) return;
                r += pw(m);
                m.tm += step;
                var v = iv(m);
                while (m.tm >= v) {
                    m.tm -= v;
                    act(m);
                }
            });
            var actualUse = r * step; if (S.useStoredElectricity && S.storedElectricity > 0) { var covered = Math.min(actualUse, S.storedElectricity); S.storedElectricity -= covered; actualUse -= covered; } S.e += actualUse;
            remaining -= step;
            if (S.t >= MONTH) {
                S.t = MONTH;
                endMonth();
                break;
            }
        }
    }

    // ------------------------------------------------------------
    // 12 月次処理：月末収支・電気代・補助金・ゲームオーバー・報告書表示
    // ------------------------------------------------------------
    // 【9】月末精算・報告書モーダル・報告書行の生成
    // 電気代は使用電力量10Eごとに1G（端数は切り上げ）。収支が3か月連続赤字でゲームオーバー。
    function endMonth() {

        // 月次集計の基準値との差分を計算
        var periodRev = Math.max(0, S.rev - S.baseRev);
        var periodAssetRev = Math.max(0, S.assetRev - S.baseAssetRev);
        var periodMade = Math.max(0, S.made - S.baseMade);
        var periodE = Math.max(0, S.e - S.baseE);

        // 電気代徴収前の所持金
        var beforeBill = S.g;

        // 支出 = 月初所持金 + 売上 + 売却収入 - 徴収前所持金
        var expenses = Math.max(
            0,
            S.monthStart + periodRev + periodAssetRev - beforeBill
        );

        // 電気代計算（10Eにつき1G、端数切り上げ）
        var bill = Math.ceil(periodE / electricityDivisor());

        // 営業収支 = ポーション売上 - 支出 - 電気代
        var net = periodRev - expenses - bill;

        // 【追加】Very Hard等のための連続黒字月数のカウント
        if (net > 0) {
            S.consecutiveProfitMonths = (S.consecutiveProfitMonths || 0) + 1;
        } else {
            S.consecutiveProfitMonths = 0;
        }

        // 電気代を徴収
        var afterBill = beforeBill - bill;

        // 助成金支給前に資金不足を判定
        S.neg = afterBill < 0 ? S.neg + 1 : 0;
        if (S.neg === 1) playSfx("赤字用.mp3");

        // マイナスなら30Gまで補填
        var subsidy = afterBill < 0 ? 30 - afterBill : 0;

        // 最終所持金
        S.g = afterBill + subsidy;

        S.paused = true;

        // 月次報告データ
        S.rep = {
            month: S.month,
            made: periodMade,
            monthStart: S.monthStart,

            rev: periodRev,
            assetRev: periodAssetRev,
            expenses: expenses,

            e: Math.ceil(periodE),
            bill: bill,
            net: net,

            beforeBill: beforeBill,
            afterBill: afterBill,

            subsidy: subsidy,
            g: S.g,
            neg: S.neg,
            difficulty: S.difficulty || "normal",
            divisor: electricityDivisor()
        };

        // 助成金が発生した場合のみシステムログに通知
        if (subsidy > 0) {
            out(
                "魔法産業協会から工房運営助成金が届きました。\n不足額 "
                + Math.abs(afterBill)
                + "Gを補填し、所持金が30Gになりました。(助成金 "
                + subsidy + "G)",
                "g"
            );
        }

        // 3か月連続で資金不足ならゲームオーバー
        if (S.neg >= 3) {
            S.over = true;
        }

        modal();
        save();
    }


    function modal() {

        var r = S.rep;
        if (!r) return;

        var h = "<h2>" + r.month + "か月目の報告書</h2><table>" +

            row("月初／会計開始時所持金", r.monthStart + "G") +
            row("製造したポーション", r.made + "本") +

            row("ポーション売上", r.rev + "G") +
            row("売却収入（機械・素材）", r.assetRev + "G") +

            row("支出", r.expenses + "G") +

            row("電気使用量", r.e + "E") +
            row("電気代(" + (r.divisor || (DIFFICULTIES[r.difficulty] || DIFFICULTIES.normal).divisor) + "E=1G)", r.bill + "G") +

            row(
                "営業収支",
                (r.net >= 0 ? "+" : "") + r.net + "G"
            ) +

            row("電気代徴収前所持金", r.beforeBill + "G") +
            row("電気代徴収後所持金", r.afterBill + "G") +

            row("運営助成金", r.subsidy + "G") +
            row("<h3>最終所持金</h3>","<h3>" + r.g + "G</h3>") +

            row("資金不足連続(3か月連続でゲームオーバー)","<h4>！" + r.neg + "か月！</h4>") +

            "</table>";

        if (S.over) {

            h += "<p class='w'>月末の電気代徴収後、所持金が3か月連続でマイナスになりました。\n工房に怖い人たちが押し寄せ、すべてを持っていかれました。\nゲームオーバー…。</p><button id='nb'>最初からやり直す</button>";

        } else {

            h += "<button id='nb'>次の月を始める</button>";

        }

        $("mb").innerHTML = h;
        $("mb").scrollTop = 0; // ▼ 追加：開く前に一番上へ戻す
        $("md").classList.add("is-open"); // ▼ 変更：滑らかに開く
        $("nb").onclick = function () {

            if (S.over) {
                // ゲームオーバーからの再スタート。通常の「次の月」処理には進まない。
                screenTransition(function () {
                    init();
                    startGameBgm();
                    pend = null;
                    $("term").innerHTML = "";
                    $("slog").innerHTML = ""; // ★追加：システムログをリセット
                    slog("機械の動きや材料切れの通知が、ここに表示されます。", "s"); // ★追加：初期案内を再表示
                    $("md").classList.remove("is-open");
                    panel();
                    bar();
                    save();
                    $("in").focus();
                    out("「もう一度やり直そう…」\nあなたは必死に働き、かき集めたお金でおじいちゃんの工房を取り戻した。\nそうして、20Gを握りしめたあなたは、再び歩き出す。");                                    return;
                });
            } else {

                // 次の月の開始
                S.month++;
                checkAchievements();
                S.t = 0;
                S.e = 0;
                S.rev = 0;
                S.assetRev = 0;
                S.made = 0;

                // 新しい月初所持金を記録
                S.monthStart = S.g;

                // 集計基準値をリセット
                S.baseRev = 0;
                S.baseAssetRev = 0;
                S.baseMade = 0;
                S.baseE = 0;

                S.paused = false;
                S.rep = null;
            }

            $("md").classList.remove("is-open"); // ▼ 変更：滑らかに閉じる

            save();
            $("in").focus();

            out(
                S.over ? "" : "--- " + S.month + "か月目が始まりました ---",
                "s"
            );

        };
    }
    function row(a, b) { return "<tr><td>" + a + "</td><td>" + b + "</td></tr>" }

    // 遊び方ダイアログは月次報告モーダルと独立して開閉する。
    function showHowto(fromTitle) {
        howtoFromTitle = fromTitle === true || !gameStarted;
        $("howto-body").scrollTop = 0;
        $("howto").classList.add("is-open");
        if (S) S.paused = true;
        $("howto-close").focus();
    }

    function hideHowto() {
        $("howto").classList.remove("is-open");
        if (howtoFromTitle || !gameStarted) {
            if (S) S.paused = true;
            $("title-howto").focus();
            return;
        }
        if (!$("md").classList.contains("is-open")) {
            S.paused = false;
            $("in").focus();
        }
    }


    // 設定画面の開閉と保存通知
    function showSettings(fromTitle) {
        settingsFromTitle = fromTitle === true || !gameStarted;
        settingsPreviousPaused = S ? !!S.paused : true;
        if (gameStarted && S) S.paused = true;
        syncAudioSettingsUI();
        $("settings-dialog").classList.add("is-open");
        $("settings-close-button").focus();
    }
    function hideSettings() {
        $("settings-dialog").classList.remove("is-open");
        if (settingsFromTitle || !gameStarted) {
            if (S) S.paused = true;
            $("title-settings").focus();
        } else {
            if (S) S.paused = settingsPreviousPaused;
            if (S && !S.paused) $("in").focus();
        }
    }
    function showSaveToast() {
        var toast = $("settings-save-toast");
        toast.classList.remove("is-visible");
        void toast.offsetWidth;
        toast.classList.add("is-visible");
        clearTimeout(settingsToastTimer);
        settingsToastTimer = setTimeout(function(){toast.classList.remove("is-visible");},1500);
    }
    function saveFromSettings() {
        if (gameStarted && S) save();
        saveAudioSettings();
        showSaveToast();
    }
    let isReturning = false;

    function returnToTitle() {
        if (isReturning) return; // 連打防止
        if (!gameStarted) { hideSettings(); return; }

        isReturning = true;

        // 2.7秒の待機中にダイアログ内の別ボタンも押せないようにする
        const dialog = $("settings-dialog");
        if (dialog) dialog.style.pointerEvents = "none";

        save();
        showSaveToast();
        playSfx("OP用効果音.mp3");

        setTimeout(function() {
            if (dialog) {
                dialog.classList.remove("is-open");
                dialog.style.pointerEvents = ""; // 次回開くときのために元に戻す
            }

            screenTransition(function() {
                gameStarted = false;
                if (S) S.paused = true;
                $("md").classList.remove("is-open");
                $("howto").classList.remove("is-open");
                closeCommandList();
                $("title-screen").style.display = "flex";
                updateContinueButton();
                startTitleBgm();
                renderNotifications();

                isReturning = false; // タイトル画面に切り替わったので解除

                setTimeout(function() {
                    typeTitle();
                }, 1000);
            });
        }, 2700);
    }

    // ------------------------------------------------------------
    // 13 ショップ：購入可能な商品一覧と商品検索
    // ------------------------------------------------------------
    // 【10】ショップの商品一覧データ・商品検索
    var GRIMOIRE_NAMES = window.ALCHEMY_DATA.GRIMOIRE_NAMES;
    var GRIMOIRE_PRICES = window.ALCHEMY_DATA.GRIMOIRE_PRICES;
    var GRIMOIRE_DESCRIPTIONS = window.ALCHEMY_DATA.GRIMOIRE_DESCRIPTIONS;
    var GRIMOIRE_SHORT_DESCRIPTIONS = window.ALCHEMY_DATA.GRIMOIRE_SHORT_DESCRIPTIONS;

    function shop() {
        var playerLv = S.level || 1;
        var c = function (t) { return S.m.filter(function (m) { return m.type === t }).length };

        // ① 機械の定義リスト（解禁レベル順に並べておくと「次の解禁」が綺麗に選ばれます）
        var machineDefs = [
            { t: "brew",        n: "調合機械Lv1",       s: "素材と魔水から自動調合",             d: "素材と魔水を入れてポーションを作る機械。", reqLv: 1 },
            { t: "move",        n: "素材移動機械Lv1",   s: "スタック素材を調合機へ自動搬送",     d: "スタックの素材を、接続した調合機械へ自動で運ぶ。", reqLv: 2 },
            { t: "well",        n: "魔水汲み機械Lv1",   s: "調合機へ魔水を自動補充",             d: "接続した調合機械へ魔水を自動で補充する。", reqLv: 3 },
            { t: "mine",        n: "採掘機械Lv1",       s: "ツルハシで素材を自動採掘",           d: "ツルハシで素材を自動で掘ってスタックに入れる。", reqLv: 4 },
            { t: "pump",        n: "泉ポンプLv1",       s: "40秒毎に魔水+1 (0.5E)",              d: "40秒に1回、魔水を1個くみ上げて持ち物に入れる(電気0.5E)。", reqLv: 5 },
            { t: "generator",   n: "発電機Lv1",         s: "電照石を燃料に電気を生成",           d: "電照石を燃料にして電気を生成する。燃料投入は手動・移動機械に対応。", reqLv: 5, basePrice: 200 },
            { t: "gmine",       n: "ガラス片採掘機Lv1", s: "ガラス片のみ自動採掘 (1E)",          d: "ガラス片だけを1〜20秒のランダムな間隔で掘る(電気1E)。", reqLv: 7 },
            { t: "bottle",      n: "空瓶生成機Lv1",     s: "ガラス片3→空瓶1 (10秒/3E)",          d: "ガラス片3個で空瓶を1つ作る(1つ10秒、電気3E)。素材移動機械でガラス片を運べる。", reqLv: 8 },
            { t: "specialBrew", n: "特別調合機械Lv1",   s: "素材A+Bで高価な特別ポーション製造",  d: "素材Aと素材Bを組み合わせ、通常より高い価格で特別ポーションを製造する。", reqLv: 12 },
            { t: "specialMove", n: "特別移動機械Lv1",   s: "指定した素材A・Bを優先搬送",         d: "設定した素材A・Bを優先順に自動搬送する。", reqLv: 13 }
        ];

        // 機械の「次に解禁されるレベル」を1つだけ特定する（例：Lv5なら次はLv7のガラス片採掘機だけ予告表示）
        var nextMachLv = null;
        machineDefs.forEach(function (m) {
            if (playerLv < m.reqLv && (nextMachLv === null || m.reqLv < nextMachLv)) {
                nextMachLv = m.reqLv;
            }
        });

        var list = [
            { cat: "強化", n: "空瓶×10", s: "調合用の瓶10個 (まとめ買い可)", d: "ポーション用の空瓶を10個。調合1回につき1個使う。", p: 10, b: function () { S.bottles += 10 } },
            {
                cat: "強化",
                n: "ツルハシLv" + (S.pick + 1),
                s: "レア素材率UP (最大Lv15・Lv5で電照石解禁)",
                d: "レアな素材が出やすくなり、上位鉱石が解禁される(最大Lv15)。ツルハシLv5から「電照石」が採掘できるようになる。",
                // 50円スタートで1レベルごとに約1.68倍（5円単位で丸め・Lv14→15で約42,000円）
                p: Math.round(50 * Math.pow(1.68, S.pick - 1) / 5) * 5,
                ok: S.pick < 15,
                b: function () {
                    S.pick++;
                    if (S.pick === 5) {
                        out("★ 新規解禁：採掘で「電照石」が手に入るようになりました！", "g");
                    }
                    // ついでに新鉱石が解禁されたレベルでもログを出すと気持ちいい！
                    var unlockMap = { 2: "蛍石", 3: "銅鉱", 4: "月長石", 6: "銀砂", 8: "紅玉", 10: "翠晶", 12: "星屑鋼", 14: "竜の涙", 15: "賢者の核" };
                    if (unlockMap[S.pick]) {
                        out("★ 新規鉱石解禁：採掘で「" + unlockMap[S.pick] + "」が出るようになりました！", "g");
                    }
                }
            },
            { cat: "強化", n: "スタック上限+20", s: "素材保管枠 +20", d: "素材スタックの上限を20増やす。", p: Math.ceil(10 * Math.pow(S.cap / 20, 1.6)), b: function () { S.cap += 20 } },
            { cat: "強化", n: "魔水最大所持数+10", s: "手持ち魔水の上限 +10", d: "手持ち魔水の最大所持数を10増やす。", p: Math.ceil(10 * Math.pow((S.waterMax || 30) / 30, 1.6)), b: function () { S.waterMax = (S.waterMax || 30) + 10 } }
        ];


        // ★ここから追加：蒸気採掘ソフト（ver.1 / ver.2）
        (function () {
            var softVer = S.mineSoftVer || 0;
            // ver.1 未所持の場合
            if (softVer === 0) {
                var unlocked1 = playerLv >= 5;
                list.push({
                    cat: "強化",
                    locked: !unlocked1,
                    reqLv: 5,
                    n: unlocked1 ? "蒸気採掘ソフトver.1" : "??? (Lv.5で解禁)",
                    s: unlocked1 ? "「掘る 2〜5」でまとめ掘りが可能になる" : "プレイヤーLv.5に到達すると解放されます",
                    d: unlocked1 ? "ターミナル拡張ソフト。コマンド「掘る 5」のように最大5回まで連続採掘できる。" : "プレイヤーLv.5に到達すると情報が解放されます。",
                    p: 700,
                    ok: unlocked1,
                    b: function () {
                        S.mineSoftVer = 1;
                        out("◆ ソフト導入完了：「掘る 2」〜「掘る 5」が使えるようになりました！", "g");
                    }
                });
            }
            // ver.1 所持済み・ver.2 未所持の場合
            else if (softVer === 1) {
                var unlocked2 = playerLv >= 12;
                list.push({
                    cat: "強化",
                    locked: !unlocked2,
                    reqLv: 12,
                    n: unlocked2 ? "蒸気採掘ソフトver.2" : "??? (Lv.12で解禁)",
                    s: unlocked2 ? "「掘る 2〜20」で大量まとめ掘りが可能になる" : "プレイヤーLv.12に到達すると解放されます",
                    d: unlocked2 ? "上位ターミナル拡張ソフト。コマンド「掘る 20」のように最大20回まで連続採掘できる。" : "プレイヤーLv.12に到達すると情報が解放されます。",
                    p: 3000,
                    ok: unlocked2,
                    b: function () {
                        S.mineSoftVer = 2;
                        out("◆ ソフト更新完了：「掘る 2」〜「掘る 20」が使えるようになりました！", "g");
                    }
                });
            }
            // ver.2 購入済みの場合
            else {
                list.push({
                    cat: "強化",
                    n: "蒸気採掘ソフトver.2（導入済）",
                    s: "「掘る 2〜20」のまとめ掘りが利用可能",
                    d: "最大20回までの連続採掘ソフト（導入済み）。",
                    p: 3000,
                    ok: false,
                    b: function () {}
                });
            }
        })();


        // ② 機械をリストに追加（解禁済み ＋ 次の解禁レベルの機械だけ表示）
        machineDefs.forEach(function (m) {
            var unlocked = playerLv >= m.reqLv;
            if (!unlocked && m.reqLv !== nextMachLv) return; // それより先の未来の機械は隠す！

            var unit = MC[m.t] != null ? MC[m.t] : m.basePrice;
            var owned = c(m.t);
            list.push({
                cat: "機械",
                locked: !unlocked,
                reqLv: m.reqLv,
                n: unlocked ? m.n : "??? (Lv." + m.reqLv + "で解禁)",
                s: unlocked ? (m.s + (owned > 0 ? " [所持:" + owned + "]" : "")) : ("プレイヤーLv." + m.reqLv + "に到達すると解放されます"),
                d: unlocked ? m.d : ("プレイヤーLv." + m.reqLv + "に到達すると情報が解放されます。"),
                p: unit * (owned + 1),
                ok: unlocked,
                b: function () { addMachine(m.t) }
            });
        });

        // ③ 魔導書の解禁レベル設定（0〜6番まで順々に解禁！）
        var grimReqLvs = [5, 6, 8, 9, 10, 11, 15];

        // 魔導書の「次に解禁されるレベル」を1つだけ特定する
        var nextGrimLv = null;
        grimReqLvs.forEach(function (reqLv) {
            if (playerLv < reqLv && (nextGrimLv === null || reqLv < nextGrimLv)) {
                nextGrimLv = reqLv;
            }
        });

        // ④ 魔導書をリストに追加（解禁済み ＋ 次の解禁レベルの魔導書だけ表示）
        GRIMOIRE_NAMES.forEach(function (name, i) {
            var reqLv = grimReqLvs[i];
            var unlocked = playerLv >= reqLv;
            if (!unlocked && reqLv !== nextGrimLv) return; // 次の解禁レベルより先のものは隠す！

            var lv = S.grimoires[i] || 0;
            var price = Math.ceil(GRIMOIRE_PRICES[i] * Math.pow(lv + 1, 1.6));
            var shortDesc = GRIMOIRE_SHORT_DESCRIPTIONS[i] || GRIMOIRE_DESCRIPTIONS[i];

            list.push({
                cat: "魔導書",
                locked: !unlocked,
                reqLv: reqLv,
                n: unlocked ? (name + (lv >= 15 ? " Lv15（最大）" : " Lv" + (lv + 1))) : ("??? (Lv." + reqLv + "で解禁)"),
                s: unlocked ? shortDesc : ("プレイヤーLv." + reqLv + "に到達すると解放されます"),
                d: unlocked ? (GRIMOIRE_DESCRIPTIONS[i] + " 現在Lv" + lv + " / 最大Lv15。Lv10でレシピを解放。") : ("プレイヤーLv." + reqLv + "に到達すると情報が解放されます。"),
                p: price,
                ok: unlocked && lv < 15,
                b: function () {
                    S.grimoires[i] = (S.grimoires[i] || 0) + 1;
                    if (S.grimoires[i] === 10 && !S.recipes[i]) {
                        S.recipes[i] = true;
                        out("◆ レシピ解放：" + RECIPE_DATA[i].name + "\n" + name + "がLv10に到達しました。", "g");
                    }
                }
            });
        });

        return list;
    }



    function key(x, list) { if (x == null) return null; if (/^\d+$/.test(x)) return list[+x - 1] || null; return list.filter(function (i) { return i.n.indexOf(x) >= 0 })[0] || null }


    // ------------------------------------------------------------
    // 14 機械管理：稼働状態・詳細情報・強化費用の計算
    // ------------------------------------------------------------
    // 【11】機械の状態・詳細メニュー・強化費用
    var GENERATOR_CONFIG = D.GENERATOR_CONFIG;
    var RECIPE_DATA = D.RECIPE_DATA;

    function recipeFor(a,b){return RECIPE_DATA.findIndex(function(r){return (r.a===a&&r.b===b)||(r.a===b&&r.b===a);});}
    function generatorFuelDuration(m){return GENERATOR_CONFIG.baseDuration*Math.pow(GENERATOR_CONFIG.durationMultiplier,Math.max(0,m.lv-1));}
    function generatorOutput(m){return GENERATOR_CONFIG.baseOutput*Math.pow(GENERATOR_CONFIG.outputMultiplier,Math.max(0,m.lv-1));}
    function stat(m) { return (m.on ? "稼働中" : "停止中") + " Lv" + m.lv + " 電気" + pw(m) + "E/秒" }
    function detail(m) {
        var l = [m.id + " [" + stat(m) + "]", intervalInfo(m)], o = [];
        if (m.type === "brew") { l.push("素材: " + (m.mat < 0 ? "なし" : MAT[m.mat] + " ×" + m.n) + " / 魔水: " + m.w + "個 + 残り" + m.runs + "回"); }
        if (m.type === "specialBrew") l.push("素材A: " + (m.matA < 0 ? "なし" : MAT[m.matA] + " ×" + m.nA) + " / 素材B: " + (m.matB < 0 ? "なし" : MAT[m.matB] + " ×" + m.nB) + " / 魔水: " + m.w + "個 + 残り" + m.runs + "回");
        if (m.type === "move") l.push("運ぶ素材: " + (m.fltA < 0 ? "未設定" : MAT[m.fltA]) + " / 接続先: " + (m.tgt || "なし"));
        if (m.type === "specialMove") l.push("素材A: " + (m.fltA < 0 ? "未設定" : MAT[m.fltA]) + " / 素材B: " + (m.fltB < 0 ? "未設定" : MAT[m.fltB]) + " / 接続先: " + (m.tgt || "なし"));
        if (m.type === "well") l.push("接続先: " + (m.tgt || "なし")); if (m.type === "bottle") l.push("ガラス片: " + m.g + "個(必要数はガラス魔導書Lvで変化)"); if(m.type === "generator") l.push("電照石燃料残り: "+formatSeconds(m.genFuelTime||0)+"秒 / 待機: "+formatSeconds(m.genWait||0)+"秒 / 発電: "+formatSeconds(generatorOutput(m)/iv(m))+"E/秒");
        o.push(m.on ? m.id + " 停止" : m.id + " 起動");
        o.push(m.id + " 強化");
        if (m.type === "generator") o.push(m.id + " 投入 電照石 1"); if (m.type === "brew" || m.type === "specialBrew") { o.push(m.id + " 投入"); o.push(m.id + " 魔水"); o.push(m.id + " 取出") } if (m.type === "bottle") o.push(m.id + " 投入");
        if (m.type === "move") { o.push(m.id + " 素材") }
        if (m.type === "specialMove") { o.push(m.id + " 素材A"); o.push(m.id + " 素材B") }
        if (m.type === "move" || m.type === "specialMove" || m.type === "well") o.push(m.id + " 接続");
        o.push(m.id + " 売却");
        o.forEach(function (x, i) { l.push(" " + (i + 1) + ") " + x + (x.slice(-2) === "強化" ? "  (必要 " + up(m) + "G)" : "")) });
        out(l.join("\n")); pend = { opts: o }
    }
    // 書き換え案：序盤は24G〜と手軽で、Lv.50に向けて綺麗にインフレする曲線
    function up(m) {
        return Math.ceil(MC[m.type] * 0.6 * Math.pow(1.13, m.lv - 1));
    }

    // ------------------------------------------------------------
    // 15 コマンド処理：入力文字列を解析し、対応するゲーム操作を実行
    // ------------------------------------------------------------
    // 【12】コマンド解析・コマンド実行・機械操作
    // runは入力欄の文字列を空白で分割し、先頭語をコマンドとして判定する。
    document.addEventListener("keydown", function (e) {
        if (!gameStarted || e.repeat) return; // ゲーム開始前（タイトル画面）と長押し連打は無視する
        playSfx("送信.mp3");
    });

    function run(line, echo) {
        var a = line.trim().replace(/　/g, " ").replace(/[０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xFEE0)).split(/\s+/), c = a[0], m, i, n;
        if (echo !== false) out("> " + line + "   (" + clock() + ")", "c");
        if (!c) return;
        if (pend && /^\d+$/.test(c)) { var p = pend; pend = null; if (p.opts && p.opts[+c - 1]) return run(p.opts[+c - 1], false); if (p.fn) return p.fn(+c); return out("その番号はありません。", "w"),playSfx("エラー音.mp3") }
        pend = null;
        if (c === "遊び方") { showHowto(),playSfx("リスト用.mp3"); return }
        if (c === "設定") { showSettings(false),playSfx("決定音.mp3"); return }
        if (S.paused || S.over) return out("報告書を確認して、次の月を始めてください。", "w"),playSfx("エラー音.mp3");
        if (c === "ガラス片") {
            var subCmd = a.slice(1, 2).join("");
            if (!subCmd) {
                playSfx("リスト用.mp3");
                out("◆ ガラス片の操作\n 1) ガラス片 売却");
                pend = { opts: ["ガラス片 売却"] };
                return;
            }
            if (subCmd === "売却") {
                var glassCount = S.stack.slice(10, 11).shift() || 0;
                if (glassCount <= 0) return out("売却できるガラス片を持っていません。", "w");
                out("何個売りますか？（所持数: " + glassCount + "個 / 1個 " + GLASS_PRICE + "G）"), playSfx("設置.mp3");
                pend = { fn: function (quantity) {
                    var currentGlass = S.stack.slice(10, 11).shift() || 0;
                    if (!(quantity > 0) || Math.floor(quantity) !== quantity) return out("売却個数は1以上の整数で指定してください。", "w"), playSfx("エラー音.mp3");
                    if (quantity > currentGlass) return out("所持数が足りません。（現在 " + currentGlass + "個）", "w"), playSfx("エラー音.mp3");
                    var revenue = quantity * GLASS_PRICE;
                    S.stack.splice(10, 1, currentGlass - quantity);
                    S.g += revenue;
                    recordSale(revenue);
                    S.assetRev += revenue;
                    out("ガラス片を" + quantity + "個売却しました。(+" + revenue + "G)");
                    save(); panel(); bar();
                } };
                return;
            }
        }

        if (c === "ヘルプ") { playSfx("リスト用.mp3"); return out("ようこそ、ヘルプへ！\n基本：状態 / 在庫 / 機械 / 掘る / 泉 / 買う / 魔導書 / レシピ / 貯電 / 遊び方 / 設定 / 実績\n貯電 使用：貯電を機械の電力消費に使う\n貯電 貯める：貯電を使わず蓄える\nガラス片 売却：ガラス片を1個4Gで売却\n買う 1 3：空瓶10本セットを3セットまとめて購入\n機械名＋起動 / 停止 / 強化 / 投入 / 魔水 / 取出 / 素材 / 素材A / 素材B / 接続 / 売却\n詳しい一覧は「コマンドリスト」で確認できます。\n初期化コマンドはありません。") }
        if (c === "状態") {
            var currentE = Math.max(0, S.e - S.baseE);
            playSfx("リスト用.mp3");
            return out(
                "所持金 " + S.g + "G / 空瓶 " + S.bottles +
                " / 魔水 " + S.water + "/" + (S.waterMax || 30) + " / ツルハシLv" + S.pick +
                "\n素材 " + tot() + "/" + S.cap +
                " / 使用中の電力 " + rate() + "E/秒" +
                " / 今月の電気代 " + Math.ceil(currentE) +
                "E(約" + Math.ceil(currentE / electricityDivisor()) + "G)" +
                "\n貯電量 " + compactNumber(S.storedElectricity || 0) + "E / 貯電使用：" + (S.useStoredElectricity ? "ON" : "OFF") +
                "\n資金不足連続 " + S.neg + "か月(3か月で破産)"
            );
        }
        if (c === "貯電") {
            var mode = a.slice(1, 2).join("");
            if (mode === "使用" || mode === "ON" || mode === "オン") {
                S.useStoredElectricity = true;
                out("貯電の使用を有効にしました。機械の電力消費を貯電で肩代わりします。", "g");
            } else if (mode === "貯める" || mode === "停止" || mode === "OFF" || mode === "オフ") {
                S.useStoredElectricity = false;
                out("貯電のみの設定にしました。発電した電気は消費せず貯めます。", "s");
            } else {
                return out("使い方：貯電 使用 ／ 貯電 貯める", "w"), playSfx("エラー音.mp3");
            }
            save(); bar(); return;
        }
        if (c === "魔導書") {
            playSfx("リスト用.mp3");
            out("◆ 魔導書一覧");
            GRIMOIRE_NAMES.forEach(function (n, i) {
                var lv = S.grimoires.slice(i, i + 1).shift() || 0;
                out((i + 1) + ". " + n + " Lv" + lv + "/15" + (lv >= 10 ? " [レシピ解放済み]" : ""));
            });
            return;
        }
        if (c === "レシピ") {
            playSfx("リスト用.mp3");
            out("◆ レシピ一覧（自力発見はプレイヤーLv15から）");
            RECIPE_DATA.forEach(function (r, i) {
                var unlocked = !!S.recipes.slice(i, i + 1).shift();
                out((i + 1) + ". " + (unlocked ? r.name : "???") + " / " + (unlocked ? MAT.slice(r.a, r.a + 1).shift() + "＋" + MAT.slice(r.b, r.b + 1).shift() : "未解放"));
            });
            out("魔導書7冊をすべてLv10にし、自力で3種類を発見すると全10種類が解放されます。");
            return;
        }

        if (c === "在庫") { var l = ["素材スタック " + tot() + "/" + S.cap]; MAT.forEach(function (x, j) { l.push(" " + (j + 1) + ") " + x + (j < 10 ? " (R" + (j + 1) + ", 売値" + PRICE[j] + "G)" : (j === 10 ? " (特殊素材。空瓶のもと)" : " (特殊鉱石。発電機の燃料)")) + " ×" + S.stack[j]) }); return out(l.join("\n")),playSfx("リスト用.mp3"); }
        if (c === "泉") {
            var room = (S.waterMax||30) - S.water; if (room <= 0) return out("魔水は持てる上限(" + (S.waterMax||30) + "個)です。", "w");
            var go = function (k) { k = Math.min(k, room); if (k <= 0) return out("1個以上を指定してください。", "w"); S.water += k; out("魔水を" + k + "個汲みました。(所持 " + S.water + "個)"),playSfx("お水.mp3")};
            if (a[1] && /^\d+$/.test(a[1])) return go(+a[1]); out("何個汲みますか?(最大" + room + ") 数字を入力"); pend = { fn: go }; return
        }

        // 掘るコマンド（蒸気採掘ソフト対応・まとめ掘り＆満杯時自動停止）
        if (c === "掘る") {
            var softVer = S.mineSoftVer || 0;
            var maxDig = softVer >= 2 ? 20 : (softVer >= 1 ? 5 : 1);
            var reqCount = 1;

            // 回数指定がある場合（例：「掘る 5」）
            if (a[1] != null) {
                if (!/^\d+$/.test(a[1]) || Number(a[1]) < 1) {
                    playSfx("エラー音.mp3");
                    return out("回数は1以上の数字で指定してください。（例：掘る 5）", "w");
                }
                reqCount = Number(a[1]);

                if (softVer === 0 && reqCount > 1) {
                    playSfx("エラー音.mp3");
                    return out("まとめ掘りには「蒸気採掘ソフトver.1」が必要です。（ショップで購入可能）", "w");
                }
                if (reqCount > maxDig) {
                    playSfx("エラー音.mp3");
                    return out("現在のソフト（ver." + softVer + "）で指定できるのは最大" + maxDig + "回までです。", "w");
                }
            }

            // 1回だけ掘る場合（従来と同じシンプルな表示）
            if (reqCount === 1) {
                var r = roll(), k = addStack(r.i, r.n);
                if (k) {
                    playSfx("掘る.mp3");
                } else {
                    playSfx("エラー音.mp3");
                }
                return out(k ? MAT[r.i] + "を" + k + "個手に入れた。" + (r.i < 10 ? "(R" + (r.i + 1) + ")" : "") : "スタックがいっぱいです。", k ? "" : "w");
            }

            // まとめ掘りの実行（2回以上）
            var gained = {};
            var doneCount = 0;
            var stoppedFull = false;

            for (var step = 0; step < reqCount; step++) {
                var r = roll();
                var k = addStack(r.i, r.n);
                if (!k) {
                    stoppedFull = true;
                    break; // スタックに追加できなくなったら随時ストップ！
                }
                doneCount++;
                gained[r.i] = (gained[r.i] || 0) + k;
            }

            if (doneCount === 0) {
                playSfx("エラー音.mp3");
                return out("スタックがいっぱいです。", "w");
            }

            playSfx("掘る.mp3");
            var summary = [];
            Object.keys(gained).forEach(function (idx) {
                var i = Number(idx);
                summary.push(MAT[i] + "×" + gained[idx] + (i < 10 ? "(R" + (i + 1) + ")" : ""));
            });

            var lines = ["◆ まとめ採掘完了（" + doneCount + "回実行）：" + summary.join("、")];
            if (stoppedFull) {
                lines.push("※スタックがいっぱいになったため途中で停止しました。");
            }
            return out(lines.join("\n"), stoppedFull ? "w" : "");
        }


        if (c === "買う" || c === "詳細") {
            var L = shop();
            // 文字幅（全角2、半角1）を揃えるヘルパー
            function padW(str, len) {
                var w = 0;
                for (var k = 0; k < str.length; k++) {
                    w += str.charCodeAt(k) > 255 ? 2 : 1;
                }
                return str + (w < len ? " ".repeat(len - w) : " ");
            }

            // 「買う」単体、または「買う 強化 / 機械 / 魔導書」でカテゴリ絞り込み表示
            var filterCat = (c === "買う" && (a[1] === "強化" || a[1] === "機械" || a[1] === "魔導書")) ? a[1] : null;
            if (a[1] == null || filterCat) {
                playSfx("リスト用.mp3");
                var t = ["◆ 商品一覧 (所持金: " + S.g + "G)" + (filterCat ? " 【" + filterCat + "のみ】" : "")];
                var o = [];
                var cats = [
                    { key: "強化", title: "【消耗・強化】" },
                    { key: "機械", title: "【自動化機械】" },
                    { key: "魔導書", title: "【魔導書】※Lv10で各レシピを解放" }
                ];


                cats.forEach(function (group) {
                    if (filterCat && filterCat !== group.key) return;
                    t.push("\n" + group.title);
                    L.forEach(function (x, j) {
                        if (x.cat !== group.key) return;
                        var numStr = (j + 1 < 10 ? " " : "") + (j + 1) + ") ";
                        var priceStr = x.locked ? ("Lv" + x.reqLv) : (x.ok === false ? "最大" : (x.p + "G"));
                        var leftCol = padW(numStr + x.n, 24);
                        var midCol = padW(priceStr, 8);
                        t.push(leftCol + midCol + "│ " + x.s);
                        if (x.ok !== false) o.push("買う " + (j + 1));
                    });
                });

                t.push("\n「買う 番号」で購入 / 「詳細 番号」で詳しい説明");
                t.push("※「買う 強化」「買う 機械」「買う 魔導書」で絞り込み可");
                out(t.join("\n"));
                pend = { opts: o };
                return;
            }

            var it = key(a[1], L);
            if (!it) return out("その商品は存在しません。", "w"), playSfx("エラー音.mp3");
            if (it.locked) return out("この商品はまだ解禁されていません。（プレイヤーLv." + it.reqLv + "で解禁）", "w"), playSfx("エラー音.mp3");
            if (c === "詳細") return out(it.n + " … " + it.d + " (" + it.p + "G)"), playSfx("リスト用.mp3");
            var purchaseCount = a[2] && /^\d+$/.test(a[2]) ? Math.max(1, Math.min(999, Number(a[2]))) : 1;
            if (it.ok === false) return out("これ以上は買えません。", "w"), playSfx("エラー音.mp3");
            if (purchaseCount > 1 && a[1] !== "1" && it.n !== "空瓶×10") return out("まとめ買いに対応しているのは空瓶セットのみです。", "w"), playSfx("エラー音.mp3");
            var totalPrice = it.p * (it.n === "空瓶×10" ? purchaseCount : 1);
            if (S.g < totalPrice) return out("お金が足りません。(必要 " + totalPrice + "G)", "w"), playSfx("エラー音.mp3");
            S.g -= totalPrice;
            if (it.n === "空瓶×10") { S.bottles += 10 * purchaseCount; S.bottlesPurchased = (S.bottlesPurchased || 0) + 10 * purchaseCount; }
            else it.b();
            save();
            return out(it.n + (it.n === "空瓶×10" && purchaseCount > 1 ? "を" + purchaseCount + "セット購入しました。" : "を購入しました。") + "(-" + totalPrice + "G)");
        }

        if (c === "機械") { if (!S.m.length) return out("機械がありません。"), playSfx("エラー音.mp3"); var o2 = [], t2 = ["◆ 機械一覧"]; playSfx("リスト用.mp3"); S.m.forEach(function (x, j) { t2.push(" " + (j + 1) + ") " + x.id + " [" + stat(x) + "]"); o2.push(x.id) }); out(t2.join("\n")); pend = { opts: o2 }; return }
        if (c === "初期化") { return out("ゲーム内コマンドからの初期化は利用できません。" , "w"); }
        if ((a[1] === "起動" || a[1] === "停止") && a.length === 2) {
            var aliases = { "調合": "brew", "調合機械": "brew", "移動": "move", "素材移動": "move", "素材移動機械": "move", "特別調合": "specialBrew", "特別調合機械": "specialBrew", "特別移動": "specialMove", "特別移動機械": "specialMove", "汲み": "well", "魔水汲み": "well", "魔水汲み機械": "well", "採掘": "mine", "採掘機械": "mine", "空瓶生成": "bottle", "空瓶生成機": "bottle", "泉ポ": "pump", "泉ポンプ": "pump", "ガラス採掘": "gmine", "ガラス片採掘": "gmine", "ガラス片採掘機": "gmine", "発電機": "generator" };
            var targets = c === "全て" ? S.m.slice() : (aliases[c] ? S.m.filter(function (x) { return x.type === aliases[c] }) : null);
            if (targets) {
                if (!targets.length) return out(c === "全て" ? "操作できる機械がありません。" : "「" + c + "」は所有していません。", "w"), playSfx("エラー音.mp3");
                var isStart = a[1] === "起動";
                targets.forEach(function (x) { x.on = isStart; if (x.on) x.warn = "" });
                playSfx(isStart ? "機械つける.mp3" : "機械とまる.mp3");
                return out((c === "全て" ? "全機械" : c + "機械") + targets.length + "台を" + a[1] + "しました。")
            }
        }

        m = find(c); if (!m) return out("「" + c + "」は分かりません。「ヘルプ」を見てください。", "w");
        var s = a[1]; if (!s) return detail(m),playSfx("リスト用.mp3");
        if (s === "起動" || s === "開始") { m.on = true; m.warn = ""; return out(m.id + "を起動しました。"),playSfx("機械つける.mp3") }
        if (s === "停止") { m.on = false; return out(m.id + "を停止しました。電気代はここで止まります。"),playSfx("機械とまる.mp3") }
        if (s === "強化") { if (m.lv >= 50) return out("最大レベルです。", "w"); var pc = up(m); if (S.g < pc) return out("お金が足りません。(必要 " + pc + "G)", "w"); S.g -= pc; m.lv++; return out(m.id + "がLv" + m.lv + "になりました。(-" + pc + "G / 電気" + pw(m) + "E/秒)"),playSfx("機械レベル.mp3") }
        if (m.type === "bottle" && s === "投入") { n = a[2] && !isNaN(+a[2]) ? +a[2] : S.stack[10]; n = Math.min(n, S.stack[10], 50 - m.g); if (!(n > 0)) return out("ガラス片を入れられません。(スタックにないか、満タン)", "w"); m.g += n; S.stack[10] -= n; return out("ガラス片を" + n + "個、" + m.id + "に入れました。"),playSfx("設置.mp3") }
        if (m.type === "generator" && s === "投入") {
            var have = S.stack[11] || 0;
            if (have <= 0) return out("電照石を持っていません。", "w"), playSfx("エラー音.mp3");
            var rawQty = (a[2] === "電照石") ? a[3] : a[2], qty;
            if (rawQty == null || rawQty === "") { qty = have; }
            else {
                qty = Number(rawQty);
                if (!isFinite(qty) || qty < 1 || Math.floor(qty) !== qty) return out("投入数は1以上の整数で指定してください。", "w"), playSfx("エラー音.mp3");
                qty = Math.min(qty, have);
            }
            S.stack[11] -= qty; m.genFuelTime = (m.genFuelTime || 0) + generatorFuelDuration(m) * qty; m.genWait = GENERATOR_CONFIG.graceSeconds; m.on = true; m.warn = "";
            save(); panel(); bar();
            return out(m.id + "に電照石を" + qty + "個投入しました。稼働可能時間：" + formatSeconds(m.genFuelTime) + "秒。", "g"), playSfx("設置.mp3");
        }
        if (m.type === "brew" && s === "投入") {
            i = matIdx(a[2]); if (i >= 10) return out("ガラス片・電照石は調合機械に入れられません。ガラス片は空瓶生成機、電照石は発電機で使用します。", "w"),playSfx("エラー音.mp3"); if (i < 0) { var t3 = ["どの素材を入れますか?"], o3 = [];playSfx("リスト用.mp3"); MAT.forEach(function (x, j) { if (S.stack[j] > 0 && j < 10) { t3.push(" " + (o3.length + 1) + ") " + x + " ×" + S.stack[j]); o3.push(m.id + " 投入 " + x) } }); if (!o3.length) return out("スタックに素材がありません。", "w"); out(t3.join("\n")); pend = { opts: o3 }; return }
            if (m.mat >= 0 && m.mat !== i) return out("この機械には「" + MAT[m.mat] + "」が入っています。先に取り出してください。", "w"),playSfx("エラー音.mp3");
            n = a[3] ? +a[3] : S.stack[i]; n = Math.min(n, S.stack[i], 50 - m.n); if (!(n > 0)) return out("入れられません。(素材不足か機械がいっぱい)", "w"),playSfx("エラー音.mp3");
            m.mat = i; m.n += n; S.stack[i] -= n; return out(MAT[i] + "を" + n + "個、" + m.id + "に入れました。"),playSfx("設置.mp3");
        }
        if (m.type === "brew" && s === "魔水") { n = a[2] ? +a[2] : 10; n = Math.min(n, S.water, 10 - m.w); if (!(n > 0)) return out("魔水を入れられません。(持っていないか満タン)", "w"),playSfx("エラー音.mp3"); S.water -= n; m.w += n; return out("魔水を" + n + "個入れました。(1個で5回稼働)"),playSfx("お水.mp3") }
        if (m.type === "brew" && s === "取出") { if (m.mat < 0) return out("取り出す素材がありません。"),playSfx("エラー音.mp3"); var kk = addStack(m.mat, m.n); m.n -= kk; if (m.n <= 0) m.mat = -1; return out("素材を" + kk + "個、スタックへ戻しました。"),playSfx("設置.mp3") }
        if (m.type === "specialBrew" && s === "投入") {
            i = matIdx(a[2]); if (i < 0 && !a[2]) { var sbOpts = [], sbLines = ["投入する素材を選んでください"];playSfx("リスト用.mp3"); MAT.forEach(function (name, j) { var ss = specialSlot(m, j); if (j < 10 && S.stack[j] > 0 && (ss === 0 ? m.nA < 50 : (ss === 1 ? m.nB < 50 : false))) { sbLines.push(" " + (sbOpts.length + 1) + ") " + name + " ×" + S.stack[j]); sbOpts.push(m.id + " 投入 " + name) } }); if (!sbOpts.length) return out("投入できる素材がありません。", "w"),playSfx("エラー音.mp3"); out(sbLines.join("\n")); pend = { opts: sbOpts }; return } if (i < 0 || i >= 10) return out("素材名を指定してください(鉱石R1〜R10)。", "w");
            n = a[3] ? +a[3] : S.stack[i]; n = Math.min(n, S.stack[i]);
            if (!(n > 0)) return out("スタックに素材がありません。", "w"),playSfx("エラー音.mp3");
            var slotIndex = specialSlot(m, i), slot = slotIndex === 0 ? "A" : (slotIndex === 1 ? "B" : "");
            if (!slot) return out("A・Bに別の素材が設定済みです。", "w"),playSfx("エラー音.mp3");
            var room = 50 - (slot === "A" ? m.nA : m.nB); n = Math.min(n, room);
            if (!(n > 0)) return out("その素材スロットは満タンです。", "w"),playSfx("エラー音.mp3");
            if (slot === "A") { m.matA = i; m.nA += n } else { m.matB = i; m.nB += n }
            S.stack[i] -= n; return out(MAT[i] + "を" + n + "個、素材" + slot + "へ投入しました。"),playSfx("設置.mp3");
        }
        if (m.type === "specialBrew" && s === "魔水") { n = a[2] ? +a[2] : 10; n = Math.min(n, S.water, 10 - m.w); if (!(n > 0)) return out("魔水を入れられません。(持っていないか満タン)", "w"); S.water -= n; m.w += n; return out("魔水を" + n + "個入れました。(1個で5回稼働)") }
        if (m.type === "specialBrew" && s === "取出") {
            var returned = 0;
            if (m.matA >= 0) { var ra = addStack(m.matA, m.nA); m.nA -= ra; returned += ra; if (m.nA <= 0) { m.nA = 0; m.matA = -1 } }
            if (m.matB >= 0) { var rb = addStack(m.matB, m.nB); m.nB -= rb; returned += rb; if (m.nB <= 0) { m.nB = 0; m.matB = -1 } }
            return out("素材を合計" + returned + "個、スタックへ戻しました。");
        }
        if (m.type === "specialMove" && (s === "素材A" || s === "素材B")) {
            i = matIdx(a[2]); if (i < 0) { var smOpts = [], smLines = ["素材" + (s === "素材A" ? "A" : "B") + "に設定する素材を選んでください"];playSfx("リスト音.mp3"); MAT.forEach(function (name, j) { smLines.push(" " + (j + 1) + ") " + name); smOpts.push(m.id + " " + s + " " + name) }); out(smLines.join("\n")); pend = { opts: smOpts }; return }
            if (s === "素材A" && m.fltB === i) return out("素材AとBには異なる素材を設定してください。", "w"),playSfx("エラー音.mp3");
            if (s === "素材B" && m.fltA === i) return out("素材AとBには異なる素材を設定してください。", "w"),playSfx("エラー音.mp3");
            if (s === "素材A") m.fltA = i; else m.fltB = i;
            m.turn = 0; return out(m.id + "の" + s + "を「" + MAT[i] + "」に設定しました。"),playSfx("設置.mp3");
        }
        if (s === "売却") {
            var contents = m.type === "brew" ? (m.mat >= 0 ? m.n : 0) : m.type === "specialBrew" ? m.nA + m.nB : m.type === "bottle" ? m.g : 0;
            if (contents > S.cap - tot()) return out("スタックの空き容量が足りません。内容物" + contents + "個を戻せないため、売却を中止しました。", "w"),playSfx("エラー音.mp3");
            var sale = Math.ceil(MC[m.type] * 0.5 * m.lv);
            if (m.type === "brew" && m.mat >= 0) { S.stack[m.mat] += m.n }
            if (m.type === "specialBrew") { if (m.matA >= 0) S.stack[m.matA] += m.nA; if (m.matB >= 0) S.stack[m.matB] += m.nB }
            if (m.type === "bottle") S.stack[10] += m.g;
            S.g += sale;
            recordSale(sale);
            S.assetRev += sale;
            m.on = false;
            S.m.forEach(function (other) { if (other.tgt === m.id) other.tgt = "" });
            S.m = S.m.filter(function (other) { return other.id !== m.id });
            save(); panel(); bar();
            return out(m.id + "を売却しました。(+" + sale + "G / 内容物" + contents + "個を返却)");
        }
        if (m.type === "move" && s === "素材") { i = matIdx(a[2]); if (i < 0) { var o4 = [], t4 = ["運ぶ素材を選んでください"];playSfx("リスト用.mp3"); MAT.forEach(function (x, j) { t4.push(" " + (j + 1) + ") " + x); o4.push(m.id + " 素材 " + x) }); out(t4.join("\n")); pend = { opts: o4 }; return } m.flt = i; m.fltA = i; return out(m.id + "は「" + MAT[i] + "」を運びます。") }
        if (s === "切断") { m.tgt = ""; return out("接続を外しました。"),playSfx("機械とまる.mp3") }
        if ((m.type === "move" || m.type === "specialMove" || m.type === "well") && s === "接続") { var tg = find(a[2]); var allowed = function (x) { return (x.type === "brew" || x.type === "specialBrew" || ((m.type === "move" || m.type === "specialMove") && (x.type === "bottle" || x.type === "generator"))) }; if (!tg || !allowed(tg)) { var o5 = [], t5 = ["どの機械につなぎますか?"];playSfx("リスト用.mp3"); S.m.filter(allowed).forEach(function (x, j) { t5.push(" " + (j + 1) + ") " + x.id); o5.push(m.id + " 接続 " + x.id) }); out(t5.join("\n")); pend = { opts: o5 }; return } m.tgt = tg.id; return out(m.id + " → " + tg.id + " に接続しました。"),playSfx("設置.mp3") }
        out("その操作はできません。「" + m.id + "」でメニューを見られます。", "w")
    }


    // ------------------------------------------------------------
    // 16 ステータス表示：所持金・電力・レベル進捗・増減アニメーション
    // ------------------------------------------------------------
    // 【13】上部ステータスバーの更新
    var _dispG = null;
    var _lastTargetG = null;
    var _gAnimClass = "";
    var _gAnimTimer = null;

    var _barDisplayCache = { clock: null, power: null, used: null, moneyTip: null, powerTip: null, usedTip: null };
    function bar() {
        if (_dispG === null) {
            _dispG = S.g;
            _lastTargetG = S.g;
        } else if (_lastTargetG !== S.g) {
            var delta = S.g - _lastTargetG; // ★ 増減額を計算

            // お金が変わった瞬間だけ、緑または赤に光らせるクラスをセット
            _gAnimClass = (delta > 0) ? "is-up" : "is-down";
            playSfx(delta > 0 ? "お金増え.mp3" : "お金減り.mp3");
            _lastTargetG = S.g;

            clearTimeout(_gAnimTimer);
            _gAnimTimer = setTimeout(function () {
                _gAnimClass = "";
                var el = document.querySelector("#bar .money-val");
                if (el) el.className = "money-val stat-tip";
            }, 350);
        }

        var currentE = Math.max(0, S.e - S.baseE);

        // 表示要素は初回だけ生成し、以降は値のみ更新してホバー演出を維持する。
        if (!$("bar").dataset.initialized) {
            $("bar").innerHTML =
                "<span id='bar-clock'></span>" +
                "<span>資金 <b id='bar-money' class='money-val stat-tip' tabindex='0'></b></span>" +
                "<span>使用中の電力 <b id='bar-power' class='stat-tip' tabindex='0'></b></span>" +
                "<span>今月の電気代 <b id='bar-used' class='stat-tip' tabindex='0'></b></span>" +
                "<span id='bar-storage'>貯電量 <b id='bar-storage-value' class='stat-tip' tabindex='0'></b></span>";
            $("bar").dataset.initialized = "true";
        }
        var clockText = clock();
        if (_barDisplayCache.clock !== clockText) {
            $("bar-clock").textContent = clockText;
            _barDisplayCache.clock = clockText;
        }
        var moneyEl = $("bar-money");
        var moneyTip = Math.round(S.g).toLocaleString() + "G";
        if (moneyEl.textContent !== compactNumber(_dispG) + "G") moneyEl.textContent = compactNumber(_dispG) + "G";
        var moneyClass = "money-val stat-tip " + _gAnimClass;
        if (moneyEl.className !== moneyClass) moneyEl.className = moneyClass;
        if (_barDisplayCache.moneyTip !== moneyTip) { moneyEl.setAttribute("data-tooltip", moneyTip); _barDisplayCache.moneyTip = moneyTip; }
        var powerRate = rate();
        var powerText = compactNumber(powerRate) + "E/秒", powerTip = powerRate.toLocaleString() + "E/秒";
        var powerEl = $("bar-power");
        if (_barDisplayCache.power !== powerText) { powerEl.textContent = powerText; _barDisplayCache.power = powerText; }
        if (_barDisplayCache.powerTip !== powerTip) { powerEl.setAttribute("data-tooltip", powerTip); _barDisplayCache.powerTip = powerTip; }
        var usedText = compactNumber(currentE) + "E (約" + compactNumber(Math.ceil(currentE / electricityDivisor())) + "G)";
        var usedTip = "使用量 " + Math.ceil(currentE).toLocaleString() + "E / 電気代 約" + Math.ceil(currentE / electricityDivisor()).toLocaleString() + "G（" + electricityDivisor() + "E=1G）";
        var usedEl = $("bar-used");
        if (_barDisplayCache.used !== usedText) { usedEl.textContent = usedText; _barDisplayCache.used = usedText; }
        if (_barDisplayCache.usedTip !== usedTip) { usedEl.setAttribute("data-tooltip", usedTip); _barDisplayCache.usedTip = usedTip; }

        var storageAmount = Math.max(0, Number(S.storedElectricity) || 0);
        var storageText = compactNumber(storageAmount) + "E";
        var storageTip = storageAmount.toLocaleString() + "E（貯電上限なし）";
        var storageColor = (S.useStoredElectricity && storageAmount > 0) ? "#55b879" : "#929292";
        var storageLabel = S.useStoredElectricity ? "貯電使用中" : "貯電のみ";
        var storageHolder = $("bar-storage"), storageValEl = $("bar-storage-value");
        if (_barDisplayCache.storage !== storageText) { storageValEl.textContent = storageText; _barDisplayCache.storage = storageText; }
        if (_barDisplayCache.storageTip !== storageTip) { storageValEl.setAttribute("data-tooltip", storageTip); _barDisplayCache.storageTip = storageTip; }
        if (_barDisplayCache.storageColor !== storageColor) { storageHolder.style.color = storageColor; _barDisplayCache.storageColor = storageColor; }
        if (_barDisplayCache.storageLabel !== storageLabel) { storageHolder.setAttribute("aria-label", storageLabel); _barDisplayCache.storageLabel = storageLabel; }

        levelPanel();
        startMoneyAnimation();
    }


    var _prevDisplayLevel = null;
    var _levelUpTimer = null;
    var _levelPanelSignature = null;

    function triggerLevelUpEffect(nextRatio) {
        var panel = $("level-panel");
        var fill = $("level-fill");
        var label = $("level-next-label");
        if (!panel) return;

        panel.classList.remove("is-levelup");
        void panel.offsetWidth;
        panel.classList.add("is-levelup");

        if (label) label.textContent = "▲ LEVEL UP!";

        if (fill) {
            fill.classList.add("is-max-flash");
            setTimeout(function() {
                fill.classList.remove("is-max-flash");
                fill.style.width = nextRatio + "%";
            }, 220);
        }

        clearTimeout(_levelUpTimer);
        _levelUpTimer = setTimeout(function() {
            panel.classList.remove("is-levelup");
            if (label) label.textContent = "NEXT LEVEL";
        }, 1650);
    }

    function levelPanel() {
        if (!S) return;
        var currentLevel = S.level || 1;
        var goal = Math.max(1, S.nextLevelGoal || 120);
        var progress = Math.max(0, S.levelProgress || 0);
        var ratio = Math.min(100, progress / goal * 100);
        var signature = [currentLevel,goal,Math.floor(progress),Math.ceil(goal-progress),ratio].join("|");
        if (_levelPanelSignature === signature) return;
        _levelPanelSignature = signature;

        var isLeveledUp = (_prevDisplayLevel !== null && currentLevel > _prevDisplayLevel);
        _prevDisplayLevel = currentLevel;

        $("level-number").textContent = "Lv." + currentLevel;
        $("level-current").textContent = Math.floor(progress).toLocaleString() + "G";
        $("level-target").textContent = "/ " + goal.toLocaleString() + "G";
        $("level-next").textContent = "次のレベルまであと" + Math.max(0, Math.ceil(goal - progress)).toLocaleString() + "G";

        if (isLeveledUp) {
            triggerLevelUpEffect(ratio);
        } else {
            var fill = $("level-fill");
            if (fill && !fill.classList.contains("is-max-flash")) {
                fill.style.width = ratio + "%";
            }
        }
    }


    // 金額が変化したときだけ動かす。目標金額に到達したらRAFを終了する。
    var _moneyRaf = null;
    function animMoneyLoop() {
        _moneyRaf = null;
        if (_dispG === null || _dispG === S.g) return;

        var diff = S.g - _dispG;
        if (Math.abs(diff) < 0.5) {
            _dispG = S.g;
        } else {
            _dispG += diff * 0.2;
        }

        var el = document.querySelector("#bar .money-val");
        if (el) {
            // パラパラ中もカンマ区切りを維持する。
            el.textContent = compactNumber(_dispG) + "G";
            el.setAttribute("data-tooltip", Math.round(S.g).toLocaleString() + "G");
        }

        if (_dispG !== S.g) {
            _moneyRaf = requestAnimationFrame(animMoneyLoop);
        }
    }

    function startMoneyAnimation() {
        if (_moneyRaf === null && _dispG !== null && _dispG !== S.g) {
            _moneyRaf = requestAnimationFrame(animMoneyLoop);
        }
    }



    // ------------------------------------------------------------
    // 17〜20 画面遷移・追加機能・イベント登録・定期更新／自動保存
    // この後のコードは、関数定義だけでなくイベント登録も含むため、
    // 元の並び順を変えずに読み込み・実行される順序を維持します。
    // ------------------------------------------------------------
    // 【14】タイトル画面・ゲーム開始・イベント登録・定期更新と保存
    function hasSave() {
        for (var i = 1; i <= SLOT_COUNT; i++) {
            if (getSlotSummary(i)) return true;
        }
        return false;
    }

    function updateContinueButton() {
        migrateLegacySaveIfNeeded();
        var available = hasSave();
        $("continue-game").disabled = !available;
        var info = $("continue-info");
        var sys = loadSystemData();
        var achDone = sys.achievements.filter(Boolean).length;
        var achTotal = sys.achievements.length || 36;
        var ltDone = longTermDefinitions.filter(function (g) { return !!sys.longTermDone[g.id]; }).length;
        var ltTotal = longTermDefinitions.length;

        if (!available) {
            info.innerHTML = "共通実績：<b>" + achDone + " / " + achTotal + "</b>　長期目標：<b>" + ltDone + " / " + ltTotal + "</b>";
            info.hidden = (achDone === 0 && ltDone === 0);
            return;
        }

        // 直近で遊んだスロット（なければ存在する最初のスロット）の概要を表示
        var targetSummary = getSlotSummary(sys.lastSlot);
        if (!targetSummary) {
            for (var i = 1; i <= SLOT_COUNT; i++) {
                targetSummary = getSlotSummary(i);
                if (targetSummary) break;
            }
        }

        info.innerHTML =
            "共通実績：<b>" + achDone + " / " + achTotal + "</b>　長期目標：<b>" + ltDone + " / " + ltTotal + "</b><br>" +
            "最終プレイ（枠" + targetSummary.slot + "）<br><b>" + difficultyName(targetSummary.difficulty) + "</b> / <b>" + targetSummary.month.toLocaleString() + "ヶ月目</b> / <b>" + targetSummary.g.toLocaleString() + "G</b>";
        info.hidden = false;
    }

    // スロット選択ダイアログを開く（mode: "new" または "continue"）
    function openSlotDialog(mode) {
        slotSelectMode = mode;
        $("slot-dialog-title").textContent = mode === "new" ? "保存先スロットを選択" : "ロードするスロットを選択";
        $("slot-dialog-desc").textContent = mode === "new"
            ? "新しく始めるセーブ枠を選んでください。（既存データがある枠は上書きされます）"
            : "続きから遊ぶセーブ枠を選んでください。";

        var listEl = $("slot-list");
        listEl.innerHTML = "";

        for (var i = 1; i <= SLOT_COUNT; i++) {
            (function (slotNum) {
                var summary = getSlotSummary(slotNum);
                var btn = document.createElement("button");
                btn.type = "button";
                btn.className = "slot-card";

                if (summary) {
                    btn.innerHTML =
                        "<div class='slot-card-head'><b>SLOT " + slotNum + "</b><span>最終保存：" + formatSavedDate(summary.savedAt) + "</span></div>" +
                        "<div class='slot-card-body'>難易度：<b>" + difficultyName(summary.difficulty) + "</b>　経過月数：<b>" + summary.month.toLocaleString() + "ヶ月目</b>　所持金：<b>" + summary.g.toLocaleString() + "G</b></div>";
                } else {
                    btn.innerHTML =
                        "<div class='slot-card-head'><b>SLOT " + slotNum + "</b><span>— 空きスロット —</span></div>" +
                        "<div class='slot-card-body'>セーブデータはありません</div>";
                    if (mode === "continue") btn.disabled = true;
                }

                btn.onclick = function () {
                    onSlotSelected(slotNum, !!summary);
                };
                listEl.appendChild(btn);
            })(i);
        }

        $("slot-dialog").classList.add("is-open");
        $("cancel-slot-dialog").focus();
    }

    function closeSlotDialog() {
        $("slot-dialog").classList.remove("is-open");
        $(slotSelectMode === "new" ? "new-game" : "continue-game").focus();
    }

    function onSlotSelected(slotNum, exists) {
        pendingTargetSlot = slotNum;
        $("slot-dialog").classList.remove("is-open");

        if (slotSelectMode === "new") {
            if (exists) {
                playSfx("セーブ消しますか.mp3");
                var p = $("overwrite-confirm").querySelector("p");
                if (p) p.textContent = "スロット " + slotNum + " のセーブデータを上書きして、新しくゲームを始めますか？";
                $("overwrite-confirm").classList.add("is-open");
                $("cancel-new-game").focus();
            } else {
                selectedDifficulty = "normal";
                showDifficultyDialog();
            }
        } else {
            if (!exists) { updateContinueButton(); return; }
            currentSlot = slotNum;
            screenTransition(function () {
                load(slotNum);
                beginGame(true);
                updateContinueButton();
            });
        }
    }

    // 全スロット共通：実績・長期目標ダイアログ
    function openRecordsDialog(tab) {
        activeRecordsTab = tab || "longterm";
        renderRecordsDialog();
        $("records-dialog").classList.add("is-open");
        $("close-records-dialog").focus();
    }

    function closeRecordsDialog() {
        $("records-dialog").classList.remove("is-open");
        if ($("title-records")) $("title-records").focus();
    }

    var isRubyShopTransitioning = false;

    var IS_RUBY_SHOP_UNDER_DEV = true; // 公開するときは false にする

    function openRubyShopScreen() {
        // ▼ ここから開発中分岐（元の処理は下にそのまま残る）
        if (IS_RUBY_SHOP_UNDER_DEV) {
            if (typeof playSfx === "function") playSfx("エラー音.mp3");
            if (typeof speakAlchemist === "function") {
                speakAlchemist("ルビーショップは現在開発中なの。完成までもう少し待っているの。");
            }
            return; // ここで処理を止めるのでショップ画面には移動しない
        }
        // ▲ ここまで開発中分岐

        if (isRubyShopTransitioning) return;
        isRubyShopTransitioning = true;
        if (typeof playSfx === "function") playSfx("OP用効果音.mp3");

        screenTransition(function () {
            $("title-screen").style.display = "none";
            $("ruby-shop-screen").hidden = false;

            // 所持ルビー数の反映（sys.ruby が未定義なら 0）
            var sys = typeof loadSystemData === "function" ? loadSystemData() : {};
            if ($("ruby-shop-count")) {
                $("ruby-shop-count").textContent = sys.ruby || 0;
            }

            startRubyShopBgm();
            isRubyShopTransitioning = false;
        });
    }

    function closeRubyShopScreen() {
        if (isRubyShopTransitioning) return;
        isRubyShopTransitioning = true;
        if (typeof playSfx === "function") playSfx("OP用効果音.mp3");

        screenTransition(function () {
            $("ruby-shop-screen").hidden = true;
            $("title-screen").style.display = "flex";
            if (typeof updateContinueButton === "function") updateContinueButton();
            startTitleBgm();
            isRubyShopTransitioning = false;
        });
    }

    if ($("title-ruby-shop")) {
        $("title-ruby-shop").onclick = openRubyShopScreen;
    }
    if ($("ruby-shop-back")) {
        $("ruby-shop-back").onclick = closeRubyShopScreen;
    }


    // 未受け取りルビーの合計を計算するヘルパー（実績:1, レシピ:3, 長期目標:5）
    function getUnclaimedRubyTotal(sys) {
        var total = 0;
        for (var i = 0; i < 36; i++) {
            if (sys.achievements[i] && !sys.claimedAchievements[i]) total += 1;
        }
        for (var r = 0; r < 10; r++) {
            if (sys.unlockedRecipes[r] && !sys.claimedRecipes[r]) total += 3;
        }
        longTermDefinitions.forEach(function (g) {
            if (sys.longTermDone[g.id] && !sys.claimedLongTerm[g.id]) total += 5;
        });
        return total;
    }

    // 個別にルビーを受け取る
    function claimSingleRuby(category, keyOrIndex) {
        var sys = loadSystemData();
        var gain = 0;
        if (category === "achievement") {
            var idx = Number(keyOrIndex);
            if (sys.achievements[idx] && !sys.claimedAchievements[idx]) {
                sys.claimedAchievements[idx] = true;
                gain = 1;
            }
        } else if (category === "recipe") {
            var rIdx = Number(keyOrIndex);
            if (sys.unlockedRecipes[rIdx] && !sys.claimedRecipes[rIdx]) {
                sys.claimedRecipes[rIdx] = true;
                gain = 3;
            }
        } else if (category === "longterm") {
            var id = String(keyOrIndex);
            if (sys.longTermDone[id] && !sys.claimedLongTerm[id]) {
                sys.claimedLongTerm[id] = true;
                gain = 5;
            }
        }
        if (gain > 0) {
            sys.ruby = (sys.ruby || 0) + gain;
            saveSystemData(sys);
            if ($("ruby-shop-count")) $("ruby-shop-count").textContent = sys.ruby;
            playSfx("依頼達成用.mp3");
            renderRecordsDialog();
        }
    }

    // 達成済みの未受け取りルビーを一括で受け取る
    function claimAllRubies() {
        var sys = loadSystemData();
        var gain = 0;
        for (var i = 0; i < 36; i++) {
            if (sys.achievements[i] && !sys.claimedAchievements[i]) {
                sys.claimedAchievements[i] = true;
                gain += 1;
            }
        }
        for (var r = 0; r < 10; r++) {
            if (sys.unlockedRecipes[r] && !sys.claimedRecipes[r]) {
                sys.claimedRecipes[r] = true;
                gain += 3;
            }
        }
        longTermDefinitions.forEach(function (g) {
            if (sys.longTermDone[g.id] && !sys.claimedLongTerm[g.id]) {
                sys.claimedLongTerm[g.id] = true;
                gain += 5;
            }
        });
        if (gain > 0) {
            sys.ruby = (sys.ruby || 0) + gain;
            saveSystemData(sys);
            if ($("ruby-shop-count")) $("ruby-shop-count").textContent = sys.ruby;
            playSfx("依頼達成用.mp3");
            renderRecordsDialog();
            showRubyClaimResult(gain); // ★ 追加：簡易リザルトを表示
        }
    }

    // ★ 追加：一括受け取り簡易リザルトの表示・非表示
    function showRubyClaimResult(gain) {
        var overlay = $("ruby-claim-result");
        var countEl = $("ruby-claim-count");
        if (!overlay || !countEl) return;
        countEl.textContent = "+" + Number(gain).toLocaleString();
        overlay.setAttribute("aria-hidden", "false");
        overlay.classList.add("is-open");
    }

    function closeRubyClaimResult() {
        var overlay = $("ruby-claim-result");
        if (!overlay || !overlay.classList.contains("is-open")) return;
        overlay.classList.remove("is-open");
        overlay.setAttribute("aria-hidden", "true");
    }

    if ($("ruby-claim-result")) {
        $("ruby-claim-result").addEventListener("pointerdown", closeRubyClaimResult);
    }


    function renderRecordsDialog() {
        var sys = loadSystemData();
        var synced = false;
        if (typeof S !== "undefined" && S && Array.isArray(S.recipes)) {
            for (var k = 0; k < 10; k++) {
                if (S.recipes[k] && !sys.unlockedRecipes[k]) { sys.unlockedRecipes[k] = true; synced = true; }
            }
        }
        if (synced) saveSystemData(sys);

        // 右上の「一括受け取り」ボタンの更新
        var claimAllBtn = $("claim-all-ruby-btn");
        if (claimAllBtn) {
            var unclaimedTotal = getUnclaimedRubyTotal(sys);
            claimAllBtn.disabled = unclaimedTotal <= 0;
            claimAllBtn.textContent = unclaimedTotal > 0
                ? ("一括受け取り (♦ +" + unclaimedTotal + ")")
                : "一括受け取り";
        }

        var talks = typeof getAlchemistTalkCount === "function" ? getAlchemistTalkCount() : 0;
        var achCount = sys.achievements.filter(Boolean).length;
        var recipeCount = sys.unlockedRecipes.filter(Boolean).length;

        $("tab-longterm").classList.toggle("is-active", activeRecordsTab === "longterm");
        $("tab-achievements").classList.toggle("is-active", activeRecordsTab === "achievements");
        if ($("tab-recipes")) $("tab-recipes").classList.toggle("is-active", activeRecordsTab === "recipes");

        var box = $("records-content");
        var html = "";

        if (activeRecordsTab === "longterm") {
            longTermDefinitions.forEach(function (g) {
                var done = !!sys.longTermDone[g.id];
                var claimed = !!sys.claimedLongTerm[g.id];
                var cur = 0;
                if (g.type === "totalMade") cur = sys.totalMadeAllSlots;
                else if (g.type === "totalSales") cur = sys.totalSalesAllSlots;
                else if (g.type === "talks") cur = talks;
                else if (g.type === "achCount") cur = achCount;
                else if (g.type === "recipeCount") cur = done ? g.target : recipeCount;
                else if (g.type === "earlySales") cur = done ? g.target : (sys.bestEarlySales || 0);
                else if (g.type === "flag") cur = done ? 1 : 0;

                var shownCur = Math.min(cur, g.target);
                var pct = Math.min(100, Math.round((shownCur / g.target) * 100));
                var progressText = g.type === "flag"
                    ? (done ? "達成済み" : "未達成")
                    : (shownCur.toLocaleString() + " / " + g.target.toLocaleString() + " (" + pct + "%)");

                var actionHtml = "";
                if (done) {
                    actionHtml = claimed
                        ? "<div class='record-claim-row'><span class='record-claimed-badge'>✓ ♦5 ルビー受取済</span></div>"
                        : "<div class='record-claim-row'><button type='button' class='btn-claim-ruby' data-claim-cat='longterm' data-claim-key='" + g.id + "'>♦ +5 ルビーを受け取る</button></div>";
                }

                html +=
                    "<div class='record-item" + (done ? " is-done" : "") + "'>" +
                    "<div class='record-item-head'><span>" + (done ? "✓ " : "") + g.title + "</span><span>" + progressText + "</span></div>" +
                    "<small>" + g.desc + "</small>" +
                    "<div class='record-progress-bar'><div class='record-progress-fill' style='width:" + pct + "%'></div></div>" +
                    actionHtml +
                    "</div>";
            });
        } else if (activeRecordsTab === "recipes") {
            RECIPE_DATA.forEach(function (r, i) {
                var ok = !!sys.unlockedRecipes[i];
                var claimed = !!sys.claimedRecipes[i];
                var sourceText = i < 7 ? (GRIMOIRE_NAMES[i] + " Lv10で解放") : "自力調合で発見（プレイヤーLv15〜）";
                var comboText = ok ? ("調合素材：" + MAT[r.a] + " ＋ " + MAT[r.b] + "（" + sourceText + "）") : ("解放条件：" + sourceText);
                var actionHtml = "";
                if (ok) {
                    actionHtml = claimed
                        ? "<div class='record-claim-row'><span class='record-claimed-badge'>✓ ♦3 ルビー受取済</span></div>"
                        : "<div class='record-claim-row'><button type='button' class='btn-claim-ruby' data-claim-cat='recipe' data-claim-key='" + i + "'>♦ +3 ルビーを受け取る</button></div>";
                }
                html +=
                    "<div class='record-item" + (ok ? " is-done" : "") + "'>" +
                    "<div class='record-item-head'><span>" + (i + 1) + ". " + (ok ? r.name : "???") + "</span><span>" + (ok ? "解放済み" : "未解放") + "</span></div>" +
                    "<small>" + comboText + "</small>" +
                    actionHtml +
                    "</div>";
            });
        } else {
            achievementDefinitions.forEach(function (d, i) {
                var ok = !!sys.achievements[i];
                var claimed = !!sys.claimedAchievements[i];
                var actionHtml = "";
                if (ok) {
                    actionHtml = claimed
                        ? "<div class='record-claim-row'><span class='record-claimed-badge'>✓ ♦1 ルビー受取済</span></div>"
                        : "<div class='record-claim-row'><button type='button' class='btn-claim-ruby' data-claim-cat='achievement' data-claim-key='" + i + "'>♦ +1 ルビーを受け取る</button></div>";
                }
                html +=
                    "<div class='record-item" + (ok ? " is-done" : "") + "'>" +
                    "<div class='record-item-head'><span>" + (i + 1) + ". " + (ok ? d[0] : "???") + "</span><span>" + (ok ? "達成" : "未達成") + "</span></div>" +
                    "<small>" + (ok ? d[1] : "条件を満たすと解除されます") + "</small>" +
                    actionHtml +
                    "</div>";
            });
        }

        box.innerHTML = html;

        // 個別受け取りボタンにクリックイベントを登録
        Array.prototype.forEach.call(box.querySelectorAll(".btn-claim-ruby"), function (btn) {
            btn.onclick = function () {
                claimSingleRuby(btn.getAttribute("data-claim-cat"), btn.getAttribute("data-claim-key"));
            };
        });
    }



    function startNewGame() {
        openSlotDialog("new");
    }

    function continueGame() {
        if (!hasSave()) { updateContinueButton(); return; }
        openSlotDialog("continue");
    }


    function typeTitle() {
        var title = "錬金工房ターミナル", index = 0, target = $("game-title");
        if (!target) return;

        var fontFamily = window.getComputedStyle(target).fontFamily;
        if (fontFamily.indexOf("DotGothic16") !== -1) {
            target.style.setProperty("--reflect-top", "127%");
            target.style.marginTop = "-23px";
            target.style.marginBottom = "31px";
            target.style.paddingTop = "20px";
        } else {
            target.style.setProperty("--reflect-top", "113%");
            target.style.marginTop = "0px";
            target.style.marginBottom = "28px";
            target.style.paddingTop = "0px";
        }

        target.textContent = "";
        target.dataset.text = "";
        var timer = setInterval(function () {
            var current = title.slice(0, ++index);
            target.textContent = current;
            target.dataset.text = current;
            playSfx("OP用タイピング音.mp3");
            if (index >= title.length) clearInterval(timer);
        }, 115);
    }

    function beginGame(isContinue) {
        pend = null;
        gameStarted = true;
        $("title-screen").style.display = "none";
        startGameBgm();
        restoreRewardNotifications();
        $("overwrite-confirm").classList.remove("is-open");
        S.paused = isContinue ? (!!S.paused && !!S.rep) : false;
        $("term").innerHTML = "";
        $("slog").innerHTML = ""; // ★追加：システムログをリセット
        slog("機械の動きや材料切れの通知が、ここに表示されます。", "s"); // ★追加：初期案内を再表示
        if (isContinue) {
            out("◆ セーブデータを読み込みました（スロット " + currentSlot + "）。\n「ヘルプ」で操作を確認できます。", "s");
        } else {
            out("◆ 錬金工房ターミナル（スロット " + currentSlot + "）\n泉の魔水と掘り出した素材で、ポーションを作って売りましょう。\n機械を増やして全自動化を目指しつつ、電気代にご注意を。\nまずはこの画面の真ん中にある「スタック」の欄から、「初心者ミッションタブ」を押して、チュートリアルを進めましょう！\n\n-tip-\n右下の「≡」ボタンを押すと遊び方、設定、コマンドリストを確認できます。", "s");
        }
        last = Date.now();
        panel(); bar(); save();
        if (S.paused && S.rep) modal();
        $("in").focus();
    }

    var selectedDifficulty = "normal";
    function showDifficultyDialog() {
        $("overwrite-confirm").classList.remove("is-open");
        $("difficulty-dialog").classList.add("is-open");
        var selected = document.querySelector('input[name="game-difficulty"][value="' + selectedDifficulty + '"]');
        if (selected) selected.checked = true;
        $("start-selected-game").focus();
    }

    function closeDifficultyDialog() {
        $("difficulty-dialog").classList.remove("is-open");
        $("new-game").focus();
    }

    function screenTransition(callback) {
        if (gameStarted) fadeOutGameBgm(420);
        else {
            fadeOutTitleBgm(420);
            fadeOutRubyShopBgm(420); // ★ ショップBGMもフェードアウト対象に追加
        }
        var curtain = $("screen-curtain");
        curtain.classList.add("is-visible");
        setTimeout(function () {
            try { callback(); }
            finally {
                setTimeout(function () { curtain.classList.remove("is-visible"); }, 1000);
            }
        }, 420);
    }




    //自動入力欄追従処置
    document.addEventListener("pointerup", (e) => {
        // ★ここに対象の入力欄のIDを入れてください（例: "command-input"）
        const input = document.getElementById("in");
        if (!input) return;

        // 入力欄が表示されていない・無効化されているときは何もしない
        if (input.disabled || input.offsetParent === null) return;

        // ボタン・リンク・他の入力欄などを押したときは邪魔しない
        if (e.target.closest("a, input, textarea, select, [data-no-autofocus]")) {
            return;
        }

        // ブラウザのフォーカス解除処理が終わった直後（0ms後）に確実にカーソルを合わせる
        setTimeout(() => {
            input.focus({ preventScroll: true });
        }, 0);
        });


    // 17 初心者ミッション・実績・コマンドリスト拡張
    // ミッション進捗、実績条件、コマンド一覧表示と既存処理への拡張をまとめています。
    // ===== 追加機能：初心者ミッション／実績／コマンドリスト =====
    var missionDefinitions = D.missionDefinitions;

    var achievementDefinitions = D.achievementDefinitions;
    var missionTab = "stock", missionPage = 0, commandTab = "single", commandDrag = null;


    function ensureExpansionData(){
        if(!S)return;
        if(!Array.isArray(S.missionDone))S.missionDone=Array(25).fill(false);
        if(!Array.isArray(S.missionClaimed))S.missionClaimed=Array(5).fill(false);
        if(!Array.isArray(S.achievements))S.achievements=Array(36).fill(false);
        if(S.lifetimeMade==null)S.lifetimeMade=0;
        if(S.specialMade==null)S.specialMade=0;
        if(S.salesSinceUpdate==null)S.salesSinceUpdate=0;
        if(S.machinesPurchasedSinceUpdate==null)S.machinesPurchasedSinceUpdate=0;
        if(S.achievementStartMonth==null)S.achievementStartMonth=Math.max(1,Number(S.month)||1);
        if(S.bottlesPurchased==null)S.bottlesPurchased=0;if(S.alchemistTalkCount==null)S.alchemistTalkCount=0;
    }
    function markMission(index){
        if(!S||index<0||index>=25||S.missionDone[index])return;
        S.missionDone[index]=true;
        var page=Math.floor(index/5),start=page*5;
        playSfx("ミッション達成.mp3")
        if(S.missionDone.slice(start,start+5).every(Boolean)&&!S.missionClaimed[page]&&!notificationQueue.some(function(n){return n.type==="missionReward"&&n.data.page===page+1;})){
            enqueueNotification("missionReward",{page:page+1,amount:Math.round(20*Math.pow(1.2,page))});
            playSfx("初心者ミッション.mp3")
        }
        renderMissionView();save();
    }
    function renderMissionView(){
        var view=$("mission-view"),stock=$("ps-content"),dot=$("mission-dot"),tab=$("stack-tab-missions");
        if(!view||!S)return;
        var allDone=S.missionDone&&S.missionDone.every(Boolean);
        if(dot)dot.classList.toggle("is-visible",!allDone);
        if(tab)tab.setAttribute("aria-label",allDone?"初心者ミッション":"初心者ミッション・未達成あり");
        view.hidden=missionTab!=="missions";stock.style.display=missionTab==="missions"?"none":"";
        if(missionTab!=="missions")return;
        var start=missionPage*5,done=S.missionDone||[];
        var html="<div class='mission-page-head'><span>"+["工房の基礎","ポーションの製造","工房の発展","自動化への道","錬金術師への道"][missionPage]+"</span><span>"+(missionPage+1)+" / 5</span></div><div class='mission-list'>";
        for(var i=start;i<start+5;i++){
            var d=missionDefinitions[i],ok=!!done[i];
            html+="<div class='mission-item"+(ok?" is-done":"")+"'><b>"+(ok?"<span class='mission-status'>✓ 達成</span>":"<span class='mission-status'>未達成</span>")+d[0]+"</b><small>"+d[1]+"<br>ヒント："+d[2]+"</small></div>";
        }
        var claimed=!!(S.missionClaimed&&S.missionClaimed[missionPage]);
        var complete=done.slice(start,start+5).every(Boolean);
        html+="</div><div class='mission-controls'><button type='button' id='mission-prev' "+(missionPage===0?"disabled":"")+">前へ</button><span>"+(complete?(claimed?"報酬受取済み":"報酬通知をクリックして受取"):"達成 "+done.slice(start,start+5).filter(Boolean).length+" / 5")+"</span><button type='button' id='mission-next' "+(missionPage===4?"disabled":"")+">次へ</button></div>";
        if(view._missionHtml===html)return;
        view.innerHTML=html;view._missionHtml=html;
        $("mission-prev").onclick=function(){missionPage=Math.max(0,missionPage-1);renderMissionView();};
        $("mission-next").onclick=function(){missionPage=Math.min(4,missionPage+1);renderMissionView();};
    }
    var _achievementSyncSignature = null;
    function checkAchievements(){
        if(!S)return;ensureExpansionData();
        var talkCount = getAlchemistTalkCount();
        var machines = S.m || [];
        var grims = S.grimoires || [];
        var hasBasicAll = ["brew", "move", "mine", "bottle"].every(function (t) {
            return machines.some(function (m) { return m.type === t; });
        }) && machines.some(function (m) { return m.type === "well" || m.type === "pump"; });
        var hasGeneratorActive = machines.some(function (m) {
            return m.type === "generator" && m.on && (m.genFuelTime || 0) > 0;
        });

        var cond = [
            /* 0 */  !!S.achievementManualMine,
            /* 1 */  !!S.achievementManualWater,
            /* 2 */  (S.lifetimeMade || 0) >= 1,
            /* 3 */  talkCount >= 50,
            /* 4 */  (S.salesSinceUpdate || 0) >= 500,
            /* 5 */  (S.salesSinceUpdate || 0) >= 5000,
            /* 6 */  (S.salesSinceUpdate || 0) >= 50000,
            /* 7 */  !!S.achievementMachineBought,
            /* 8 */  machines.length >= 5,
            /* 9 */  machines.length >= 20,
            /* 10 */ !!S.achievementUpgrade,
            /* 11 */ !!S.achievementLevelTen || machines.some(function (m) { return m.lv >= 10; }),
            /* 12 */ hasBasicAll,
            /* 13 */ hasGeneratorActive,
            /* 14 */ machines.some(function (m) { return m.lv >= 30; }),
            /* 15 */ grims.some(function (lv) { return lv >= 10; }),
            /* 16 */ grims.some(function (lv) { return lv >= 15; }),
            /* 17 */ !!S.achievementOwnSpecialBrew,
            /* 18 */ !!S.achievementOwnSpecialMove,
            /* 19 */ !!S.achievementAutoMove,
            /* 20 */ (S.lifetimeMade || 0) >= 500,
            /* 21 */ (S.lifetimeMade || 0) >= 3000,
            /* 22 */ (S.specialMade || 0) >= 1,
            /* 23 */ !!S.achievementFiveActive,
            /* 24 */ !!S.achievementStackFull,
            /* 25 */ (S.pick || 1) >= 10,
            /* 26 */ !!S.achievementMonthCompleted,
            /* 27 */ (S.month || 1) >= 6 && (S.achievementStartMonth || 1) < 6,
            /* 28 */ (S.consecutiveProfitMonths || 0) >= 3,
            /* 29 */ (S.month || 1) >= 10 && (S.achievementStartMonth || 1) < 10,
            /* 30 */ (S.lifetimeMade || 0) >= 10000,
            /* 31 */ !!S.achievementWastePower,
            /* 32 */ !!S.achievementBankruptcy,
            /* 33 */ !!S.achievementCap1000,
            /* 34 */ (S.bottlesPurchased || 0) >= 5000
        ];

        for(var i=0;i<35;i++){
            if(cond[i]&&!S.achievements[i]){
                S.achievements[i]=true;
                enqueueNotification("timed",{title:"実績解除："+achievementDefinitions[i][0],message:achievementDefinitions[i][1],duration:4800});
            }
        }
        if(S.achievements.slice(0,35).every(Boolean)&&!S.achievements[35]){
            S.achievements[35]=true;
            enqueueNotification("timed",{title:"実績解除：明らかな苦労人",message:"他の35個の実績をすべて解除した。",duration:6000});
        }
        // 累計値・会話回数・難易度／月・実績状態が変化したときだけ共通データを同期する。
        var syncSignature = [
            Number(S.lifetimeMade)||0, Number(S.lifetimeSales)||0, talkCount,
            S.difficulty||"", Number(S.month)||1, S.achievementProfit?1:0,
            S.achievements.map(function(v){return v?1:0;}).join("")
        ].join("|");
        if (_achievementSyncSignature !== syncSignature) {
            _achievementSyncSignature = syncSignature;
            updateSystemProgressAndGoals();
        }
    }
    function outputAchievements(){
        ensureExpansionData();
        var lines=["◆ 実績一覧（"+S.achievements.filter(Boolean).length+" / 36）"];
        achievementDefinitions.forEach(function(d,i){lines.push((i+1)+". "+(S.achievements[i]?d[0]+" — "+d[1]:"???"));});
        out(lines.join("\n"));
    }

    function commandListData(){
        return D.COMMAND_LIST;
    }


    function renderCommandList() {
        var data = commandListData(), items = data[commandTab] || data.single, root = $("command-window-content");
        root.innerHTML = items.map(function (x) {
            return "<details class='command-entry'><summary>" + x[0] + "</summary><p>" + x[1] + "</p></details>";
        }).join("");

        // ★ ここに追加（アコーディオンが開いた瞬間に効果音を鳴らす）
        Array.prototype.forEach.call(root.querySelectorAll("details.command-entry"), function (det) {
            det.addEventListener("toggle", function () {
                if (det.open) playSfx("リスト用.mp3"); // ← 鳴らしたいファイル名に変更
            });
        });

        Array.prototype.forEach.call($("command-window-tabs").querySelectorAll("button"), function (b) {
            b.classList.toggle("is-active", b.dataset.commandTab === commandTab);
        });
    }

    function openCommandList(){
        $("command-window").classList.add("is-open");renderCommandList();
        if(gameStarted)S.paused=S.paused;
    }
    function closeCommandList(){$("command-window").classList.remove("is-open");if(gameStarted&&!S.paused)$("in").focus();}
    function installExpansion(){
        ensureExpansionData();
        var oldRecordSale=recordSale;
        recordSale=function(amount){oldRecordSale(amount);if(S)S.salesSinceUpdate=(S.salesSinceUpdate||0)+Math.max(0,Number(amount)||0);};
        var oldPanel=panel, _missionRenderSignature = null;
        panel=function(){
            oldPanel();
            var signature=(S.missionDone||[]).join("")+"|"+(S.missionClaimed||[]).join("")+"|"+missionPage+"|"+missionTab;
            if(signature!==_missionRenderSignature){_missionRenderSignature=signature;renderMissionView();}
        };
        var oldRun=run;
        run=function(line,echo){
            var before={
                bottles:S.bottles,water:S.water,stack:S.stack.slice(),
                machines:S.m.map(function(m){return {id:m.id,type:m.type,lv:m.lv,on:m.on,mat:m.mat,n:m.n,w:m.w,matA:m.matA,nA:m.nA,matB:m.matB,nB:m.nB,fltA:m.fltA,fltB:m.fltB,tgt:m.tgt};}),
                cap:S.cap,pick:S.pick,made:S.lifetimeMade||0,
                active:S.m.filter(function(m){return m.on;}).length,
                total:tot(),
                grimTotal:(S.grimoires||[]).reduce(function(a,b){return a+b;},0)
            };
            var raw=String(line||"").trim().replace(/　/g," "),tokens=raw.split(/\s+/),c=tokens[0]||"";
            if(c==="実績"){if(echo!==false)out("> "+line+"   ("+clock()+")","c");outputAchievements();return;}
            if(c==="コマンドリスト"){if(echo!==false)out("> "+line+"   ("+clock()+")","c");openCommandList();return;}
            oldRun(line,echo);

            var afterMachines=S.m.map(function(m){return {id:m.id,type:m.type,lv:m.lv,on:m.on,mat:m.mat,n:m.n,w:m.w,matA:m.matA,nA:m.nA,matB:m.matB,nB:m.nB,fltA:m.fltA,fltB:m.fltB,tgt:m.tgt};});
            afterMachines.forEach(function(m){
                var old=before.machines.find(function(x){return x.id===m.id;});
                if(!old)return;
                if(m.type==="brew"&&(m.n>old.n||m.mat!==old.mat))markMission(6);   // 6: 素材を投入しよう
                if(m.type==="brew"&&m.w>old.w)markMission(7);                      // 7: 魔水を投入しよう
                if(m.type==="brew"&&!old.on&&m.on)markMission(8);                  // 8: 調合機械を起動しよう
                if(old.on&&!m.on)markMission(14);                                  // 14: 機械を停止してみよう
                if(m.type==="move"&&m.fltA!==old.fltA)markMission(16);             // 16: 移動機械に素材を設定しよう
                if(m.type==="move"&&m.tgt!==old.tgt&&m.tgt)markMission(17);        // 17: 機械を接続しよう
            });

            if(c==="状態")markMission(0);                                          // 0: 工房の「状態」を確認しよう
            if(c==="掘る"&&tot()>before.total){markMission(1);S.achievementManualMine=true;} // 1: 素材を採掘しよう
            if(S.water>before.water){if(c==="泉"||before.water!==S.water){markMission(2);S.achievementManualWater=true;}} // 2: 魔水を汲もう
            if(c==="在庫")markMission(3);                                          // 3: 在庫を確認しよう
            if(c==="機械")markMission(4);                                          // 4: 機械を調べよう
            if(/^調合\d+$/.test(c)&&tokens.length===1&&S.m.some(function(m){return m.id===c&&m.type==="brew";}))markMission(5); // 5: 調合機械を確認しよう
            if(S.lifetimeMade>before.made)markMission(9);                          // 9: ポーションを製造しよう
            if(c==="買う"&&tokens.length===1)markMission(10);                      // 10: 商品一覧を確認しよう
            if((S.bottlesPurchased||0)>0&&S.bottles>before.bottles)markMission(11); // 11: 空瓶を購入しよう
            if(S.pick>before.pick)markMission(12);                                 // 12: ツルハシを強化しよう

            if(S.m.length>before.machines.length){
                S.achievementMachineBought=true;
                S.machinesPurchasedSinceUpdate=(S.machinesPurchasedSinceUpdate||0)+(S.m.length-before.machines.length);
                var added=S.m.filter(function(m){return !before.machines.some(function(x){return x.id===m.id;});});
                added.forEach(function(m){
                    if(m.type==="move"){markMission(15);S.achievementOwnMove=true;} // 15: 移動機械を導入しよう
                    if(m.type==="mine"){markMission(19);S.achievementOwnMine=true;} // 19: 採掘機械を導入しよう
                    if(m.type==="well"||m.type==="pump"){markMission(20);S.achievementOwnWater=true;} // 20: 魔水汲み機械を導入しよう
                    if(m.type==="gmine")S.achievementOwnGmine=true;
                    if(m.type==="bottle")S.achievementOwnBottle=true;
                    if(m.type==="specialBrew")S.achievementOwnSpecialBrew=true;
                    if(m.type==="specialMove")S.achievementOwnSpecialMove=true;
                });
            }

            if(S.m.some(function(m){var old=before.machines.find(function(x){return x.id===m.id;});if(old&&m.lv>old.lv){S.achievementUpgrade=true;if(old.lv<10&&m.lv>=10)S.achievementLevelTen=true;return true;}return false;})){
                markMission(13); // 13: 機械を強化しよう
            }

            // 21: 素材を売却しよう（いずれかのスタックが減り、所持金が増えた場合）
            if(S.stack.some(function(cnt,idx){return cnt<before.stack[idx];})&&tot()<before.total){
                markMission(21);
            }

            if(before.pick<5&&S.pick>=5)S.achievementPickaxeFive=true;
            if(before.cap<1000&&S.cap>=1000)S.achievementCap1000=true;
            if(before.active<5&&S.m.filter(function(m){return m.on;}).length>=5)S.achievementFiveActive=true;
            if(before.total<S.cap&&tot()>=S.cap)S.achievementStackFull=true;
            if(tokens[1]==="素材"&&/^移動\d+$/.test(c))markMission(16);
            if(tokens[1]==="接続"&&/^移動\d+$/.test(c))markMission(17);

            // 22: 3台以上の機械を同時稼働
            if(S.m.filter(function(m){return m.on;}).length>=3)markMission(22);
            // 23: プレイヤーLv5到達（売買直後にも判定）
            if((S.level||1)>=5)markMission(23);
            // 24: 魔導書を1冊購入
            if((S.grimoires||[]).reduce(function(a,b){return a+b;},0)>before.grimTotal)markMission(24);

            renderMissionView();checkAchievements();
        };
        var oldAct=act;
        act=function(m){
            var beforeMade=S.made,beforeBottles=S.bottles,beforeStack=tot();
            oldAct(m);
            var produced=Math.max(0,S.made-beforeMade);
            if(produced){
                S.lifetimeMade=(S.lifetimeMade||0)+produced;
                if(m.type==="specialBrew")S.specialMade=(S.specialMade||0)+produced;
                markMission(9); // 9: ポーションを製造しよう
                if((S.level||1)>=5)markMission(23); // 23: 自動売却でLv5到達した場合も達成！
            }
            if((m.type==="move"||m.type==="specialMove")&&tot()<beforeStack){
                S.achievementAutoMove=true;
                markMission(18); // 18: 自動搬送を開始しよう
            }
            if(produced||m.type==="bottle"||m.type==="move"||m.type==="specialMove")checkAchievements();
        };
        var oldTick=tick;
        tick=function(dt){
            var beforeTotal=tot();
            oldTick(dt);
            if(beforeTotal<S.cap&&tot()>=S.cap){
                S.achievementStackFull=true;
                checkAchievements();
            }
        };
        var oldEndMonth=endMonth;
        endMonth=function(){
            oldEndMonth();
            if(S.rep){
                S.achievementMonthCompleted=true;
                if(Number(S.rep.net)>0)S.achievementProfit=true;
                if(Number(S.rep.e)>500000&&Number(S.rep.made)<100)S.achievementWastePower=true;
                if(S.over)S.achievementBankruptcy=true;
            }
            checkAchievements();save();
        };
        $("stack-tab-stock").onclick=function(){missionTab="stock";$("stack-tab-stock").classList.add("is-active");$("stack-tab-missions").classList.remove("is-active");$("stack-tab-stock").setAttribute("aria-selected","true");$("stack-tab-missions").setAttribute("aria-selected","false");renderMissionView();};
        $("stack-tab-missions").onclick=function(){missionTab="missions";$("stack-tab-missions").classList.add("is-active");$("stack-tab-stock").classList.remove("is-active");$("stack-tab-missions").setAttribute("aria-selected","true");$("stack-tab-stock").setAttribute("aria-selected","false");renderMissionView();};
        $("terminal-menu-button").onclick=function(){var a=$("terminal-menu-actions"),open=!a.classList.contains("is-open");a.classList.toggle("is-open",open);$("terminal-menu-button").setAttribute("aria-expanded",String(open));a.setAttribute("aria-hidden",String(!open));};
        $("menu-howto").onclick=function(){$("terminal-menu-actions").classList.remove("is-open");$("terminal-menu-button").setAttribute("aria-expanded","false");showHowto(false);};
        $("menu-settings").onclick=function(){$("terminal-menu-actions").classList.remove("is-open");$("terminal-menu-button").setAttribute("aria-expanded","false");showSettings(false);};
        $("menu-commands").onclick=function(){$("terminal-menu-actions").classList.remove("is-open");$("terminal-menu-button").setAttribute("aria-expanded","false");openCommandList();};
        $("command-window-close").onclick=closeCommandList;
        $("command-window-tabs").onclick=function(e){var b=e.target.closest("button[data-command-tab]");if(!b)return;commandTab=b.dataset.commandTab;renderCommandList();};
        $("command-window-head").addEventListener("pointerdown",function(e){
            if(e.target.closest("button"))return;
            var w=$("command-window"),r=w.getBoundingClientRect();commandDrag={x:e.clientX-r.left,y:e.clientY-r.top};e.currentTarget.setPointerCapture&&e.currentTarget.setPointerCapture(e.pointerId);
        });
        $("command-window").addEventListener("pointermove",function(e){
            if(!commandDrag)return;var w=$("command-window"),left=Math.max(0,Math.min(window.innerWidth-w.offsetWidth,e.clientX-commandDrag.x)),top=Math.max(0,Math.min(window.innerHeight-80,e.clientY-commandDrag.y));w.style.left=left+"px";w.style.top=top+"px";
        });
        $("command-window").addEventListener("pointerup",function(){commandDrag=null;});
        $("command-window").addEventListener("pointercancel",function(){commandDrag=null;});
        document.addEventListener("keydown",function(e){if(e.key==="Escape"&&$("command-window").classList.contains("is-open"))closeCommandList();});
        renderMissionView();
    }


    // ============================================================
    // 18 オープニング演出：ロゴ表示・クリック待機・タイトル画面への移行
    // ============================================================

    (async function() {
    const opScreen = $("op-screen");
        const opLogoBtn = $("op-logo-btn");
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

        // 先に裏で済ませておいて良い初期設定
        installExpansion();
        init();
        loadAudioSettings();
        updateContinueButton();

        // 1. フォント読み込み完了を待つ
        await Promise.race([document.fonts.ready, wait(3000)]);

        // 1秒後にロゴをふわっと表示
        await wait(1000);
        opScreen.classList.add("is-ready");

        // 3. ユーザーがロゴをクリックするまでずっと待つ
        await new Promise((resolve) => {
            opLogoBtn.addEventListener("pointerdown", () => {
                opScreen.classList.add("is-clicked"); // ガイド文字を先に消す
                if (typeof unlockAudio === "function") unlockAudio();
                setTimeout(() => {
                    playSfx("OP用効果音.mp3");
                }, 400);
                resolve();
            }, { once: true });
        });

        // 4. 押されてから3000ms（3秒）余韻を残す
        await wait(3000);

        // ★5. 3000ms経ったら、ロゴがふわっと霧散し始める！
        opScreen.classList.add("is-dispersing");

        // ロゴが霧散していく様子を1.2秒間しっかり見せる
        await wait(1200);

        // 6. 黒い幕をフェードアウトさせ、タイトルBGMをスタート！
        opScreen.classList.add("is-finished");
        window.isOpFinished = true; // （先ほどのBGMガード用フラグ）
        startTitleBgm();

        // 7. タイトル画面が見えたらタイプライター演出を開始！
        await wait(600);
        typeTitle();
        await wait(1000)
        greetAlchemistOnTitle();

    })();


    document.addEventListener("pointerdown", unlockAudio, { once: true });
    document.addEventListener("pointerdown", function(e){ if(!audioUnlocked) unlockAudio(); var b=e.target.closest && e.target.closest("button"); if(b && !b.disabled) playSfx("決定音.mp3"); });
    $("title-settings").onclick = function(){ showSettings(true); };
    $("settings-close-button").onclick = hideSettings;
    $("settings-save-button").onclick = saveFromSettings;
    $("settings-title-button").onclick = returnToTitle;
    $("settings-bgm-volume").oninput = function(){ audioSettings.bgm=Number(this.value)/100; applyAudioSettings(); };
    $("settings-sfx-volume").oninput = function(){ audioSettings.sfx=Number(this.value)/100; applyAudioSettings(); };
    $("settings-dialog").onclick = function(e){ if(e.target === $("settings-dialog")) hideSettings(); };
    window.addEventListener("resize", positionNotifications);
    $("new-game").onclick = startNewGame;
    $("continue-game").onclick = continueGame;
    $("title-howto").onclick = function () { showHowto(true); };


    // 19 錬金術師との会話：吹き出し、挨拶、会話回数、特別演出
    // 錬金術師の女の子をクリックしたときの吹き出し処理（1文字ずつ表示）
    var alchemistLines = D.alchemistLines;
    var alchemistHideTimer = null;
    var alchemistTypeTimer = null;


    // 初回・再訪時の挨拶セリフ
    var alchemistGreetingNoSave = D.alchemistGreetingNoSave;
    var alchemistGreetingWithSave = D.alchemistGreetingWithSave;


    // 50回目演出中のクリックロック用フラグ
    var isAlchemistLocked = false;

    // 好きなセリフを吹き出しで1文字ずつ喋らせる共通関数（完了時コールバック対応）
    function speakAlchemist(line, onComplete) {
        var bubble = $("speech-bubble");
        if (!bubble || !line) return;

        // 連打や割り込みされたとき用に、前のタイマーを両方リセットする
        clearTimeout(alchemistHideTimer);
        clearInterval(alchemistTypeTimer);

        var index = 0;
        bubble.textContent = "";
        bubble.classList.add("is-visible");

        // 45ミリ秒ごとに1文字ずつ追加する
        alchemistTypeTimer = setInterval(function () {
            index++;
            bubble.textContent = line.slice(0, index);

            // 最後まで表示し終わったらタイマーを止め、3.5秒後に吹き出しを消す
            if (index >= line.length) {
                clearInterval(alchemistTypeTimer);
                alchemistHideTimer = setTimeout(function () {
                    bubble.classList.remove("is-visible");
                    // 吹き出しが消えたタイミングで完了処理があれば実行
                    if (typeof onComplete === "function") {
                        onComplete();
                    }
                }, 3500);
            }
        }, 45);
    }

    // タイトル画面到達時に呼ぶ挨拶関数
    function greetAlchemistOnTitle() {
        var line = hasSave()
            ? alchemistGreetingWithSave[Math.floor(Math.random() * alchemistGreetingWithSave.length)]
            : alchemistGreetingNoSave;
        speakAlchemist(line);
    }

    // 会話回数を独立して保存・取得する関数
    var TALK_COUNT_KEY = KEY + "_alchemist_talks";
    function getAlchemistTalkCount() {
        return Number(localStorage.getItem(TALK_COUNT_KEY)) || 0;
    }
    function addAlchemistTalkCount() {
        var count = getAlchemistTalkCount() + 1;
        localStorage.setItem(TALK_COUNT_KEY, String(count));
        if (S) checkAchievements();
        return count;
    }

    // 錬金術師の女の子をクリックしたときの処理
    if ($("alchemist-box")) {
        $("alchemist-box").addEventListener("pointerdown", function () {
            // 50回目の特別セリフ表示中はクリックを受け付けない
            if (isAlchemistLocked) return;

            var count = addAlchemistTalkCount();

            // 50回達成した瞬間だけの特別演出！
            if (count === 50) {
                playSfx("実績用.mp3")
                isAlchemistLocked = true; // ロック開始

                speakAlchemist(
                    "そんなに話しかけて…………秘密は誰にも教えないのだよ？　まぁ、いつか君がもっと私に興味を持ってくれたら………なんてねなの",
                    function () {
                        isAlchemistLocked = false; // 吹き出しが消えたらロック解除
                    }
                );

                // ★ここにあった「旧セーブ書き換え」と「enqueueNotification("achievement", ...)」を丸ごと削除しました！
                return;
            }


            // 通常時のランダムセリフ
            var line = alchemistLines[Math.floor(Math.random() * alchemistLines.length)];
            speakAlchemist(line);
        });
    }



    $("cancel-new-game").onclick = function () { $("overwrite-confirm").classList.remove("is-open"); $("new-game").focus(); };
    $("confirm-new-game").onclick = showDifficultyDialog;
    $("cancel-difficulty").onclick = closeDifficultyDialog;
    $("start-selected-game").onclick = function () {
        // 20 UIイベント登録：タイトル・設定・ダイアログ・フォームなどの操作を接続
    var checked = document.querySelector('input[name="game-difficulty"]:checked');
        selectedDifficulty = checked ? checked.value : "normal";
        currentSlot = pendingTargetSlot;
        $("difficulty-dialog").classList.remove("is-open");
        screenTransition(function () {
            init(selectedDifficulty);
            beginGame(false);
            updateContinueButton();
            showHowto();
        });
    };

    $("difficulty-dialog").onclick = function (e) { if (e.target === $("difficulty-dialog")) closeDifficultyDialog(); };
    $("overwrite-confirm").onclick = function (e) { if (e.target === $("overwrite-confirm")) { $("overwrite-confirm").classList.remove("is-open"); $("new-game").focus(); } };
    
    // ▼ ここから：スロット選択＆実績・長期目標ダイアログの操作
    $("cancel-slot-dialog").onclick = closeSlotDialog;
    $("slot-dialog").onclick = function (e) { if (e.target === $("slot-dialog")) closeSlotDialog(); };
    if ($("title-records")) $("title-records").onclick = function () { openRecordsDialog("longterm"); };
    $("close-records-dialog").onclick = closeRecordsDialog;
    $("records-dialog").onclick = function (e) { if (e.target === $("records-dialog")) closeRecordsDialog(); };
    $("tab-longterm").onclick = function () { activeRecordsTab = "longterm"; renderRecordsDialog(); };
    $("tab-achievements").onclick = function () { activeRecordsTab = "achievements"; renderRecordsDialog(); };
    $("tab-recipes").onclick = function () { activeRecordsTab = "recipes"; renderRecordsDialog(); };
    if ($("claim-all-ruby-btn")) $("claim-all-ruby-btn").onclick = claimAllRubies;
    // ▲ ここまで
    
    var cmdHistoryIdx = -1;

    function pushCommandHistory(cmd) {
        var trimmed = (cmd || "").trim();
        if (!trimmed) return;
        if (!Array.isArray(S.cmdHistory)) S.cmdHistory = [];
        // 直前とまったく同じコマンドは連続で積まない
        if (S.cmdHistory[S.cmdHistory.length - 1] !== trimmed) {
            S.cmdHistory.push(trimmed);
            // 多すぎないように最新50件まで保持
            if (S.cmdHistory.length > 1) S.cmdHistory.shift();
        }
        cmdHistoryIdx = S.cmdHistory.length;
    }

    $("in").onkeydown = function (e) {
        if (!gameStarted) return;
        var list = Array.isArray(S.cmdHistory) ? S.cmdHistory : [];
        if (cmdHistoryIdx === -1 || cmdHistoryIdx > list.length) {
            cmdHistoryIdx = list.length;
        }

        if (e.key === "ArrowUp") {
            if (list.length === 0) return;
            e.preventDefault();
            if (cmdHistoryIdx > 0) cmdHistoryIdx--;
            $("in").value = list[cmdHistoryIdx] || "";
        } else if (e.key === "ArrowDown") {
            if (list.length === 0) return;
            e.preventDefault();
            if (cmdHistoryIdx < list.length - 1) {
                cmdHistoryIdx++;
                $("in").value = list[cmdHistoryIdx] || "";
            } else {
                cmdHistoryIdx = list.length;
                $("in").value = "";
            }
        }
    };

    $("f").onsubmit = function (e) {
        e.preventDefault();
        if (!gameStarted) return;
        var v = $("in").value;
        pushCommandHistory(v); // ← ここで履歴に保存！
        $("in").value = "";
        run(v);
        save();
        panel();
        bar();
    };

    $("howto-close").onclick = hideHowto;
    $("howto").onclick = function (e) { if (e.target === $("howto")) hideHowto() };
    document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && $("settings-dialog").classList.contains("is-open")) hideSettings();
        if (e.key === "Escape" && $("howto").classList.contains("is-open")) hideHowto();
        if (e.key === "Escape" && $("slot-dialog").classList.contains("is-open")) closeSlotDialog();
        if (e.key === "Escape" && $("records-dialog").classList.contains("is-open")) closeRecordsDialog();
        if (e.key === "Escape" && $("overwrite-confirm").classList.contains("is-open")) { $("overwrite-confirm").classList.remove("is-open"); $("new-game").focus(); }
        if (e.key === "Escape" && $("difficulty-dialog").classList.contains("is-open")) closeDifficultyDialog();
    });
    document.addEventListener("pointerdown", function () { if (gameStarted && !$("md").classList.contains("is-open") && !$("howto").classList.contains("is-open") && !$("settings-dialog").classList.contains("is-open") && !$("slot-dialog").classList.contains("is-open") && !$("records-dialog").classList.contains("is-open") && !$("overwrite-confirm").classList.contains("is-open") && !$("command-window").classList.contains("is-open") && !$("terminal-menu-actions").classList.contains("is-open") && !window.getSelection().toString()) $("in").focus() });

    // 20-2 定期更新・自動保存：250msごとのゲーム更新、5秒ごとのセーブ
    var last = Date.now();
    setInterval(function () {
        if (!gameStarted) return;
        var n = Date.now(), dt = (n - last) / 1000; last = n;
        tick(dt); panel(); bar();
    }, 250);
    setInterval(function () { if (gameStarted) save(); }, 5000);
    slog("機械の動きや材料切れの通知が、ここに表示されます。", "s");
    
    // 21 クリック演出：波紋・きらめきを専用の内側IIFEで管理
    // ※描画用プールの準備はDOM読み込み完了後に行います。
    //クリックのアニメーション
    (() => {
        const RIPPLE_POOL_SIZE = 12;
        const SPARKLE_POOL_SIZE = 60;

        const ripplePool = [];
        const sparklePool = [];
        let rippleIndex = 0;
        let sparkleIndex = 0;

        function initClickEffectPools() {
            const fragment = document.createDocumentFragment();

            for (let i = 0; i < RIPPLE_POOL_SIZE; i++) {
            const el = document.createElement('div');
            el.className = 'click-ripple';
            fragment.appendChild(el);
            ripplePool.push({ el, anim: null });
            }

            for (let i = 0; i < SPARKLE_POOL_SIZE; i++) {
            const el = document.createElement('div');
            el.className = 'click-sparkle';
            fragment.appendChild(el);
            sparklePool.push({ el, anim: null });
            }

            document.body.appendChild(fragment);
        }

        function spawnRipple(x, y) {
            playSfx("クリック音.mp3")
            const item = ripplePool[rippleIndex];
            rippleIndex = (rippleIndex + 1) % RIPPLE_POOL_SIZE;

            if (item.anim) item.anim.cancel();

            // 35pxの半分（17.5px）でクリック位置と中心を一致させる
            const base = `translate3d(${x - 17.5}px, ${y - 17.5}px, 0)`;

            item.anim = item.el.animate([
            { transform: `${base} scale(0.25)`, opacity: 0.75 },
            { transform: `${base} scale(1.25)`, opacity: 0 }
            ], {
            duration: 800,
            easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
            fill: 'forwards'
            });
        }

        function spawnSparkles(x, y) {
            const count = 4 + Math.floor(Math.random() * 3);

            for (let i = 0; i < count; i++) {
            const item = sparklePool[sparkleIndex];
            sparkleIndex = (sparkleIndex + 1) % SPARKLE_POOL_SIZE;

            if (item.anim) item.anim.cancel();

            const colorRand = Math.random();
            item.el.classList.remove('is-cmd', 'is-acc');
            if (colorRand < 0.25) item.el.classList.add('is-cmd');
            else if (colorRand < 0.6) item.el.classList.add('is-acc');

            const angle = Math.random() * Math.PI * 2;
            const dist = 20 + Math.random() * 28;
            const endX = x + Math.cos(angle) * dist;
            const endY = y + Math.sin(angle) * dist - (8 + Math.random() * 12);

            const scale = 0.65 + Math.random() * 0.5;
            const startRot = Math.random() * 90;
            const endRot = startRot + (Math.random() > 0.5 ? 90 : -90);
            const duration = 1000 + Math.random() * 500;

            item.anim = item.el.animate([
                {
                transform: `translate3d(${x - 6}px, ${y - 6}px, 0) scale(0.2) rotate(${startRot}deg)`,
                opacity: 0
                },
                {
                transform: `translate3d(${(x + endX) / 2 - 6}px, ${(y + endY) / 2 - 6}px, 0) scale(${scale}) rotate(${(startRot + endRot) / 2}deg)`,
                opacity: 0.9,
                offset: 0.25
                },
                {
                transform: `translate3d(${endX - 6}px, ${endY - 6}px, 0) scale(${scale * 0.4}) rotate(${endRot}deg)`,
                opacity: 0
                }
            ], {
                duration: duration,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                fill: 'forwards'
            });
            }
        }

        // DOM読み込み完了後にプールを生成
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initClickEffectPools);
        } else {
            initClickEffectPools();
        }

        window.addEventListener('pointerdown', (e) => {
            spawnRipple(e.clientX, e.clientY);
            spawnSparkles(e.clientX, e.clientY);
        }, { passive: true });
    })();

    // ゲーム専用の保存キーだけを初期化対象にする（本体）
    window.__alchemyResetStorage = function () {
        var keys = [KEY, SYSTEM_KEY, AUDIO_SETTINGS_KEY, TALK_COUNT_KEY];
        for (var slot = 1; slot <= SLOT_COUNT; slot++) keys.push(getSlotKey(slot));
        keys.forEach(function (key) {
            try { localStorage.removeItem(key); } catch (e) {}
        });
    };

    // デバッグ用：コンソールで「初期化」と打つだけで確認ダイアログ＆完全リロード
    Object.defineProperty(window, "初期化", {
        get: function () {
            if (!confirm("【警告】すべてのセーブデータ・設定を完全に消去して初期化しますか？")) {
                return "初期化をキャンセルしました。";
            }
            window.__alchemyResetStorage(); // ← 上の安全な削除処理を呼ぶ！
            sessionStorage.clear();
            setTimeout(function () {
                location.reload();
            }, 300);
            return "データを完全に消去し、再読み込みします...";
        },
        configurable: true
    });

})();


    // プレイヤー向け初期化コマンド／アクセサは削除。開発者用 window.__alchemyResetStorage は維持。
