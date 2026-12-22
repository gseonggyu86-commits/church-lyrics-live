/**
 * 주찬양 자막 송출기 - 듀얼 창 + 무설치 로컬 브리지 실시간 동기화 엔진
 * 1) 로컬 브리지(http://127.0.0.1) 환경:
 *    - SSE(/api/events) + POST(/api/state, /api/screen-event) 초저지연 실시간 동기화
 *    - Windows 확장 모니터 자동 감지(/api/monitors) + 원클릭 띄우기(/api/screen/open) / 닫기(/api/screen/close)
 * 2) file:// (단독 HTML 직접 열기) 폴백 환경:
 *    - window.postMessage + BroadcastChannel + localStorage 3중 채널 그대로 유지
 */
(function (global) {
  'use strict';

  const CHANNEL_NAME = 'church_subtitle_live_channel_v1';
  const STORAGE_KEY = 'church_subtitle_live_last_state_v1';
  const MAX_LOCALSTORAGE_CHARS = 180000;

  function isLocalHttpOrigin() {
    try {
      const proto = window.location.protocol;
      const host = window.location.hostname;
      return (proto === 'http:' || proto === 'https:') && (host === '127.0.0.1' || host === 'localhost');
    } catch (_) {
      return false;
    }
  }

  function createChannel() {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        return new BroadcastChannel(CHANNEL_NAME);
      }
    } catch (_) {}
    return null;
  }

  /**
   * 송출 콘솔 측 브로드캐스터
   */
  class ConsoleBroadcaster {
    constructor(onScreenMessage, onBridgeStatus) {
      this.channel = createChannel();
      this.screenWin = null;
      this.isConnected = false;
      this.lastPongAt = 0;
      this.lastPayload = null;
      this.onScreenMessage = typeof onScreenMessage === 'function' ? onScreenMessage : () => {};
      this.onBridgeStatus = typeof onBridgeStatus === 'function' ? onBridgeStatus : () => {};

      this.bridgeAvailable = false;
      this.bridgeStatus = null;
      this._sse = null;
      this._pendingStatePayload = null;
      this._sendingState = false;

      this._bindListeners();
      if (isLocalHttpOrigin()) {
        this._initBridge();
      }
    }

    _bindListeners() {
      const handleMsg = (data) => {
        if (!data || typeof data !== 'object' || data.__churchSync !== true) return;
        if (data.type === 'SCREEN_HELLO' || data.type === 'SCREEN_PONG') {
          this.isConnected = true;
          this.lastPongAt = Date.now();
          if (data.type === 'SCREEN_HELLO' && this.lastPayload) {
            this.send(this.lastPayload);
          }
          this.onScreenMessage(data);
        } else if (data.type === 'SCREEN_BYE') {
          this.isConnected = false;
          this.onScreenMessage(data);
        } else {
          this.onScreenMessage(data);
        }
      };

      this._handleIncomingMsg = handleMsg;
      window.addEventListener('message', (event) => handleMsg(event.data));
      if (this.channel) {
        this.channel.onmessage = (event) => handleMsg(event.data);
      }

      // 주기적 연결 상태 점검 (file:// 팝업용)
      setInterval(() => {
        if (this.screenWin && this.screenWin.closed) {
          this.screenWin = null;
          if (!this.bridgeAvailable || !(this.bridgeStatus && this.bridgeStatus.screenOpen)) {
            if (this.isConnected) {
              this.isConnected = false;
              this.onScreenMessage({ type: 'SCREEN_BYE' });
            }
          }
        } else if (this.screenWin && !this.screenWin.closed) {
          this.send({ type: 'CONSOLE_PING' }, false);
        }
      }, 2500);
    }

    async _initBridge() {
      try {
        const res = await fetch('/api/status', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!data || data.bridge !== true) return;

        this.bridgeAvailable = true;
        this._applyBridgeStatus(data);
        this._connectConsoleSse();

        window.addEventListener('beforeunload', () => {
          try {
            if (this._sse) this._sse.close();
            if (navigator.sendBeacon) {
              navigator.sendBeacon('/api/console-bye', '');
            }
          } catch (_) {}
        });
      } catch (_) {
        this.bridgeAvailable = false;
      }
    }

    _applyBridgeStatus(status) {
      if (!status || typeof status !== 'object') return;
      this.bridgeStatus = status;
      const openNow = Boolean(status.screenOpen || (this.screenWin && !this.screenWin.closed));
      this.isConnected = openNow;
      this.onBridgeStatus(status);
    }

    _connectConsoleSse() {
      if (typeof EventSource === 'undefined') return;
      if (this._sse) {
        try { this._sse.close(); } catch (_) {}
      }
      const es = new EventSource('/api/events?role=console');
      this._sse = es;

      es.onmessage = (ev) => {
        if (!ev || !ev.data) return;
        try {
          const parsed = JSON.parse(ev.data);
          this._handleIncomingMsg(parsed);
        } catch (_) {}
      };

      es.addEventListener('bridge-status', (ev) => {
        if (!ev || !ev.data) return;
        try {
          const status = JSON.parse(ev.data);
          this._applyBridgeStatus(status);
        } catch (_) {}
      });
    }

    async refreshMonitors() {
      if (!this.bridgeAvailable) return null;
      try {
        const res = await fetch('/api/monitors', { cache: 'no-store' });
        if (!res.ok) return null;
        const data = await res.json();
        this._applyBridgeStatus(data);
        return data;
      } catch (_) {
        return null;
      }
    }

    async openScreen(options = {}) {
      // 1. 무설치 로컬 브리지 연결 시: 확장 모니터에 바로 전체화면/창 모드 자동 배치
      if (this.bridgeAvailable) {
        try {
          // 열기 직전 최신 슬라이드 상태를 브리지 메모리에 먼저 올려 첫 프레임부터 즉시 표시
          if (this.lastPayload) {
            await this._postBridgeStateNow(this.lastPayload);
          }
          const reqBody = {};
          if (Number.isInteger(options.monitorIndex)) {
            reqBody.monitorIndex = options.monitorIndex;
          }
          if (typeof options.fullscreen === 'boolean') {
            reqBody.fullscreen = options.fullscreen;
          }
          const res = await fetch('/api/screen/open', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reqBody)
          });
          if (res.ok) {
            const data = await res.json();
            this._applyBridgeStatus(data);
            if (this.lastPayload) {
              setTimeout(() => this.send(this.lastPayload, true), 350);
              setTimeout(() => this.send(this.lastPayload, true), 900);
            }
            return { viaBridge: true, status: data };
          }
        } catch (_) {}
      }

      // 2. 폴백(file:// 직접 실행 등): 일반 팝업 창 오픈
      if (this.screenWin && !this.screenWin.closed) {
        try {
          this.screenWin.focus();
        } catch (_) {}
        if (this.lastPayload) {
          this.send(this.lastPayload);
        }
        return { viaBridge: false, win: this.screenWin };
      }

      const features = 'width=1280,height=720,menubar=no,toolbar=no,location=no,status=no,resizable=yes';
      this.screenWin = window.open('screen.html', 'church_worship_screen_win', features);
      if (this.screenWin) {
        this.isConnected = true;
        const pushInitial = () => {
          if (this.lastPayload) this.send(this.lastPayload);
          this.send({ type: 'CONSOLE_PING' }, false);
        };
        setTimeout(pushInitial, 250);
        setTimeout(pushInitial, 700);
      }
      return { viaBridge: false, win: this.screenWin };
    }

    async closeScreen() {
      // 모든 경로로 닫기 신호 전송
      this.send({ type: 'CLOSE_SCREEN' }, false);

      if (this.screenWin && !this.screenWin.closed) {
        try { this.screenWin.close(); } catch (_) {}
      }
      this.screenWin = null;

      if (this.bridgeAvailable) {
        try {
          const res = await fetch('/api/screen/close', { method: 'POST' });
          if (res.ok) {
            const data = await res.json();
            this._applyBridgeStatus(data);
            return { viaBridge: true, status: data };
          }
        } catch (_) {}
      }

      this.isConnected = false;
      this.onScreenMessage({ type: 'SCREEN_BYE' });
      return { viaBridge: false };
    }

    async _postBridgeStateNow(msg) {
      try {
        await fetch('/api/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(msg)
        });
      } catch (_) {}
    }

    _enqueueBridgeState(msg) {
      // 빠른 연타 시 중간 프레임을 건너뛰고 최신 상태를 순서대로 전송
      this._pendingStatePayload = msg;
      if (this._sendingState) return;
      this._sendingState = true;
      (async () => {
        try {
          while (this._pendingStatePayload) {
            const next = this._pendingStatePayload;
            this._pendingStatePayload = null;
            await this._postBridgeStateNow(next);
          }
        } finally {
          this._sendingState = false;
        }
      })();
    }

    send(payload, remember = true) {
      const msg = Object.assign({}, payload, { __churchSync: true, sentAt: Date.now() });
      if (remember && msg.type === 'RENDER_SLIDE') {
        this.lastPayload = msg;
      }

      // 0. 로컬 브리지 SSE 중계 (독립 프로필 확장 스크린 창과 100% 실시간 동기화)
      if (this.bridgeAvailable && msg.type !== 'CONSOLE_PING') {
        this._enqueueBridgeState(msg);
      }

      // 1. 직접 postMessage (file:// 환경 핵심 채널)
      if (this.screenWin && !this.screenWin.closed) {
        try {
          this.screenWin.postMessage(msg, '*');
        } catch (_) {}
      }

      // 2. BroadcastChannel (동일 프로필 탭 지원)
      if (this.channel) {
        try {
          this.channel.postMessage(msg);
        } catch (_) {}
      }

      // 3. localStorage 경량 백업
      if (remember && msg.type === 'RENDER_SLIDE') {
        try {
          const json = JSON.stringify(msg);
          if (json.length <= MAX_LOCALSTORAGE_CHARS) {
            localStorage.setItem(STORAGE_KEY, json);
          }
        } catch (_) {}
      }
    }
  }

  /**
   * 성도용 예배 스크린 측 리시버
   */
  class ScreenReceiver {
    constructor(onMessage) {
      this.channel = createChannel();
      this.onMessage = typeof onMessage === 'function' ? onMessage : () => {};
      this._lastTimestamp = 0;
      this._sse = null;
      this._useBridge = isLocalHttpOrigin();
      this._bindListeners();
    }

    _bindListeners() {
      const handleMsg = (data) => {
        if (!data || typeof data !== 'object' || data.__churchSync !== true) return;
        if (data.type === 'CLOSE_SCREEN') {
          this.onMessage(data);
          return;
        }
        if (data.type === 'CONSOLE_PING') {
          this.reply({ type: 'SCREEN_PONG' });
          return;
        }
        if (data.sentAt && data.sentAt < this._lastTimestamp) return;
        if (data.sentAt) this._lastTimestamp = data.sentAt;
        this.onMessage(data);
      };

      window.addEventListener('message', (event) => handleMsg(event.data));
      if (this.channel) {
        this.channel.onmessage = (event) => handleMsg(event.data);
      }
      window.addEventListener('storage', (event) => {
        if (event.key === STORAGE_KEY && event.newValue) {
          try {
            handleMsg(JSON.parse(event.newValue));
          } catch (_) {}
        }
      });

      if (this._useBridge && typeof EventSource !== 'undefined') {
        try {
          const es = new EventSource('/api/events?role=screen');
          this._sse = es;
          es.onmessage = (ev) => {
            if (!ev || !ev.data) return;
            try {
              handleMsg(JSON.parse(ev.data));
            } catch (_) {}
          };
        } catch (_) {}
      }

      window.addEventListener('beforeunload', () => {
        try {
          if (this._sse) this._sse.close();
        } catch (_) {}
        this.reply({ type: 'SCREEN_BYE' });
      });

      // 초기 저장 상태 복원 시도 후 콘솔에 핸드셰이크 발송
      try {
        const cached = localStorage.getItem(STORAGE_KEY);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed && parsed.__churchSync) handleMsg(parsed);
        }
      } catch (_) {}

      this.reply({ type: 'SCREEN_HELLO' });
    }

    reply(payload) {
      const msg = Object.assign({ __churchSync: true, sentAt: Date.now() }, payload);
      if (this._useBridge) {
        try {
          if (msg.type === 'SCREEN_BYE' && navigator.sendBeacon) {
            navigator.sendBeacon('/api/screen-event', JSON.stringify(msg));
          } else {
            fetch('/api/screen-event', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(msg)
            }).catch(() => {});
          }
        } catch (_) {}
      }
      if (window.opener && !window.opener.closed) {
        try {
          window.opener.postMessage(msg, '*');
        } catch (_) {}
      }
      if (this.channel) {
        try {
          this.channel.postMessage(msg);
        } catch (_) {}
      }
    }
  }

  global.ChurchSync = {
    ConsoleBroadcaster,
    ScreenReceiver
  };
})(window);
