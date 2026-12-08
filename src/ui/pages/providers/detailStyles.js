export const PROVIDER_DETAIL_STYLES = `
      :root, [data-theme="light"] {
        --pd-card-bg: #ffffff;
        --pd-text: #09090b;
        --pd-label: #52525b;
        --pd-border: #000000;
        --pd-border-subtle: #e4e4e7;
        --pd-surface-2: #f4f4f5;
        --pd-surface-3: #e4e4e7;
        --pd-shadow-ink: #000000;
      }
      [data-theme="dark"] {
        --pd-card-bg: #15161a;
        --pd-text: #f4f4f6;
        --pd-label: #a1a1aa;
        --pd-border: #71717a;
        --pd-border-subtle: #383842;
        --pd-surface-2: #1e2026;
        --pd-surface-3: #282a33;
        --pd-shadow-ink: #000000;
      }

      /* Reset Card Radius & Frame Neobrutalist */
      .main .provider-chassis-card,
      .main .rack-control-module,
      .main .channel-strips-card,
      .main .model-fleet-card,
      .main #acp-workers {
        border-radius: 0 !important;
        border: 2.5px solid var(--pd-border, #71717a) !important;
        box-shadow: 4px 4px 0 var(--pd-shadow-ink, #000000) !important;
        background: var(--pd-card-bg, #15161a) !important;
        position: relative !important;
        margin-bottom: 20px !important;
      }
      .main .provider-chassis-card,
      .main .channel-strips-card,
      .main .model-fleet-card,
      .main #acp-workers {
        padding: 0 !important;
      }
      .fusion-bento-grid > .provider-chassis-card,
      .fusion-bento-grid > .rack-control-module {
        margin-bottom: 0 !important;
      }

      [data-theme="light"] .main .provider-chassis-card,
      [data-theme="light"] .main .rack-control-module,
      [data-theme="light"] .main .channel-strips-card,
      [data-theme="light"] .main .model-fleet-card,
      [data-theme="light"] .main #acp-workers,
      [data-theme="light"] .main .subnav-bar {
        background: #ffffff !important;
        border: 2.5px solid #000000 !important;
        box-shadow: 4px 4px 0 #000000 !important;
      }

      /* Universal Neobrutalist Hardware Screw */
      .hw-screw {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        border: 1px solid var(--pd-border, #71717a);
        background: var(--pd-surface-3, #282a33);
        position: absolute;
        box-shadow: inset 0 0 1px #000;
        pointer-events: none;
        z-index: 5;
      }
      .hw-screw::after {
        content: "";
        position: absolute;
        width: 6px;
        height: 1px;
        background: var(--pd-border, #71717a);
        top: 2.5px;
        left: 0;
      }
      [data-theme="light"] .hw-screw {
        background: #e4e4e7;
        border: 1px solid #000000;
        box-shadow: none;
      }
      [data-theme="light"] .hw-screw::after {
        background: #000000;
      }
      .screw-tl { top: 6px; left: 6px; }
      .screw-tr { top: 6px; right: 6px; }
      .screw-bl { bottom: 6px; left: 6px; }
      .screw-br { bottom: 6px; right: 6px; }

      /* BENTO MASTER GRID (2fr : 1.15fr) */
      .fusion-bento-grid {
        display: grid;
        grid-template-columns: 2fr 1.15fr;
        gap: 16px;
        margin-bottom: 20px;
        align-items: stretch;
      }
      @media (max-width: 960px) {
        .fusion-bento-grid { grid-template-columns: 1fr; }
      }

      /* CHASSIS HEADER */
      .chassis-header-top {
        padding: 18px 20px 14px;
        border-bottom: 2px dashed var(--pd-border, #71717a);
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 14px;
        flex-wrap: wrap;
      }
      [data-theme="light"] .chassis-header-top {
        border-bottom-color: #000000;
      }
      .chassis-id-block {
        display: flex;
        align-items: center;
        gap: 14px;
        min-width: 0;
      }
      .chassis-avatar-bezel {
        width: 48px;
        height: 48px;
        border: 2.5px solid var(--pd-border, #71717a);
        background: var(--pd-surface-2, #1e2026);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 22px;
        font-weight: 900;
        box-shadow: 2.5px 2.5px 0 var(--pd-shadow-ink, #000);
        flex-shrink: 0;
      }
      [data-theme="light"] .chassis-avatar-bezel {
        background: #f4f4f5;
        border-color: #000000;
        box-shadow: 2.5px 2.5px 0 #000000;
      }
      .chassis-title h1, .chassis-title h2 {
        font-size: 20px;
        font-weight: 900;
        letter-spacing: -0.02em;
        line-height: 1.2;
        margin: 0;
        color: var(--pd-text, #f4f4f6);
      }
      [data-theme="light"] .chassis-title h1,
      [data-theme="light"] .chassis-title h2 {
        color: #09090b !important;
      }
      .chassis-meta-line {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        color: var(--pd-label, #a1a1aa);
        margin-top: 4px;
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .chassis-meta-line code {
        font-size: 12px;
        padding: 1px 6px;
      }
      [data-theme="light"] .chassis-meta-line {
        color: #52525b !important;
      }
      .chassis-node-status {
        color: #6ee7b7;
        font-weight: 900;
      }
      [data-theme="light"] .chassis-node-status {
        color: #065f46 !important;
      }

      /* 4-CELL TELEMETRY LEDGER STRIP */
      .chassis-telemetry-strip {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        background: var(--pd-surface-2, #1e2026);
      }
      [data-theme="light"] .chassis-telemetry-strip {
        background: #f4f4f5 !important;
        border-top: 1.5px solid #000000 !important;
      }
      @media (max-width: 640px) {
        .chassis-telemetry-strip { grid-template-columns: repeat(2, 1fr); }
      }
      .telemetry-cell {
        padding: 12px 16px 14px;
        border-right: 1.5px solid var(--pd-border, #71717a);
        position: relative;
        min-width: 0;
      }
      .telemetry-cell:last-child {
        border-right: none;
      }
      [data-theme="light"] .telemetry-cell {
        border-right: 1.5px solid #000000 !important;
      }
      [data-theme="light"] .telemetry-cell:last-child {
        border-right: none !important;
      }
      @media (max-width: 640px) {
        .telemetry-cell:nth-child(2n) { border-right: none !important; }
        .telemetry-cell:nth-child(-n+2) { border-bottom: 1.5px solid var(--pd-border, #71717a); }
        [data-theme="light"] .telemetry-cell:nth-child(-n+2) { border-bottom: 1.5px solid #000000 !important; }
      }
      .telemetry-label {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--pd-label, #a1a1aa);
        margin-bottom: 4px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      [data-theme="light"] .telemetry-label {
        color: #52525b !important;
      }
      .telemetry-value {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 16px;
        font-weight: 900;
        letter-spacing: -0.01em;
        display: flex;
        align-items: center;
        gap: 6px;
        color: var(--pd-text, #f4f4f6);
      }
      [data-theme="light"] .telemetry-value {
        color: #09090b !important;
      }
      .telemetry-load-pct,
      .telemetry-load-value {
        color: #6ee7b7;
      }
      [data-theme="light"] .telemetry-load-pct,
      [data-theme="light"] .telemetry-value.telemetry-load-value {
        color: #065f46 !important;
      }

      .led-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #6ee7b7;
        box-shadow: 0 0 6px #6ee7b7;
        display: inline-block;
        flex-shrink: 0;
      }
      [data-theme="light"] .led-dot {
        background: #6ee7b7;
        border: 1px solid #000000;
        box-shadow: none;
      }
      .led-dot.is-down {
        background: var(--danger, #ef4444) !important;
        box-shadow: 0 0 6px var(--danger, #ef4444) !important;
      }

      /* HARDWARE CONCURRENCY MODULE */
      .rack-control-module {
        padding: 18px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
      }
      .module-title-bar {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        font-weight: 900;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        padding-bottom: 8px;
        border-bottom: 2px solid var(--pd-border, #71717a);
        margin-bottom: 12px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        color: var(--pd-text, #f4f4f6);
      }
      [data-theme="light"] .module-title-bar {
        color: #09090b !important;
        border-bottom-color: #000000;
      }
      .badge-tag {
        font-size: 10.5px;
        padding: 3px 7px;
        background: var(--pd-card-bg, #15161a);
        border: 1px solid var(--pd-border, #71717a);
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-weight: 900;
        color: var(--pd-text, #f4f4f6);
      }
      [data-theme="light"] .badge-tag {
        background: #f4f4f5;
        border: 1.5px solid #000000;
        color: #09090b;
      }
      .stepper-control-box {
        background: var(--pd-card-bg, #15161a);
        border: 2px solid var(--pd-border, #71717a);
        padding: 12px;
        box-shadow: 2px 2px 0 var(--pd-shadow-ink, #000);
        margin-bottom: 12px;
      }
      [data-theme="light"] .stepper-control-box {
        background: #fafafa;
        border-color: #000000;
      }
      .stepper-label {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11px;
        font-weight: 800;
        text-transform: uppercase;
        color: var(--pd-label, #a1a1aa);
      }
      [data-theme="light"] .stepper-label {
        color: #52525b !important;
      }
      .arcade-stepper-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-top: 8px;
      }
      .arcade-btn {
        width: 38px;
        height: 38px;
        border: 2px solid var(--pd-border, #71717a);
        background: var(--pd-surface-2, #1e2026);
        color: var(--pd-text, #f4f4f6);
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-weight: 900;
        font-size: 19px;
        cursor: pointer;
        box-shadow: 2px 2px 0 var(--pd-shadow-ink, #000);
        display: flex;
        align-items: center;
        justify-content: center;
        user-select: none;
        transition: transform 0.08s ease;
      }
      [data-theme="light"] .arcade-btn {
        background: #ffffff;
        color: #09090b;
        border-color: #000000;
      }
      .arcade-btn:hover {
        background: #ccff00;
        color: #000000;
        border-color: #000000;
        transform: translate(-1px, -1px);
      }
      .arcade-display-number {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 28px;
        font-weight: 900;
        color: #ccff00;
        text-shadow: 0 0 8px rgba(204, 255, 0, 0.35);
        user-select: none;
      }
      [data-theme="light"] .arcade-display-number {
        color: #0a0a0a !important;
        text-shadow: none !important;
      }

      .queue-info-card {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11.5px;
        color: var(--pd-label, #a1a1aa);
        line-height: 1.45;
        background: var(--pd-card-bg, #15161a);
        border: 1.5px solid var(--pd-border-subtle, #383842);
        padding: 8px 10px;
        margin-bottom: 12px;
      }
      .queue-info-card strong {
        color: var(--pd-text, #f4f4f6);
      }
      [data-theme="light"] .queue-info-card {
        background: #f4f4f5;
        border-color: #000000;
        color: #52525b !important;
      }
      [data-theme="light"] .queue-info-card strong {
        color: #09090b !important;
      }

      /* BUTTONS NEOBRUTALISM */
      .btn-nb {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11.5px;
        font-weight: 800;
        text-transform: uppercase;
        padding: 6px 12px;
        border: 2px solid var(--pd-border, #71717a);
        background: var(--pd-surface-2, #1e2026);
        color: var(--pd-text, #f4f4f6);
        box-shadow: 2px 2px 0 var(--pd-shadow-ink, #000);
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        text-decoration: none;
        transition: transform 0.08s ease, box-shadow 0.08s ease;
      }
      [data-theme="light"] .btn-nb {
        background: #ffffff;
        color: #09090b;
        border-color: #000000;
      }
      .btn-nb:hover {
        transform: translate(-1px, -1px);
        box-shadow: 3px 3px 0 var(--pd-shadow-ink, #000);
        background: var(--pd-surface-3, #282a33);
      }
      [data-theme="light"] .btn-nb:hover {
        background: #f4f4f5;
        color: #09090b;
      }
      .btn-nb:disabled {
        opacity: 0.45;
        cursor: not-allowed;
        transform: none;
        box-shadow: none;
      }
      .btn-nb-primary {
        background: #6ee7b7 !important;
        color: #000000 !important;
        border: 2px solid #000000 !important;
      }
      .btn-nb-primary:hover {
        background: #a7f3d0 !important;
        color: #000000 !important;
      }
      .btn-nb-concurrency,
      .btn-nb-neon {
        background: #ccff00 !important;
        color: #000000 !important;
        border: 2px solid #000000 !important;
      }
      .btn-nb-concurrency:hover,
      .btn-nb-neon:hover {
        background: #d9ff33 !important;
        color: #000000 !important;
      }
      .btn-nb-danger {
        background: #ef4444 !important;
        color: #ffffff !important;
        border-color: #000000 !important;
      }
      .btn-nb-danger:hover {
        background: #dc2626 !important;
        color: #ffffff !important;
      }

      /* WATERFALL CHANNEL STRIPS */
      .block-header-strip {
        background: var(--pd-surface-2, #1e2026);
        border-bottom: 2px solid var(--pd-border, #71717a);
        padding: 12px 20px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px;
      }
      [data-theme="light"] .block-header-strip {
        background: #f4f4f5 !important;
        border-bottom: 1.5px solid #000000 !important;
      }
      .block-header-title {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 13px;
        font-weight: 900;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        color: var(--pd-text, #f4f4f6);
      }
      [data-theme="light"] .block-header-title {
        color: #09090b !important;
      }
      .block-header-sub {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        color: var(--pd-label, #a1a1aa);
      }
      [data-theme="light"] .block-header-sub {
        color: #52525b !important;
      }
      .channel-strips-wrapper {
        padding: 16px 20px 18px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .empty-sub-hint {
        margin-top: 8px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        color: var(--pd-label, #a1a1aa);
      }
      [data-theme="light"] .empty-sub-hint {
        color: #52525b !important;
      }
      .account-channel-strip {
        border: 2px solid var(--pd-border, #71717a);
        background: var(--pd-surface-2, #1e2026);
        padding: 10px 14px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 12px 14px;
        box-shadow: 2.5px 2.5px 0 var(--pd-shadow-ink, #000);
        position: relative;
        transition: transform 0.08s ease, box-shadow 0.08s ease;
      }
      [data-theme="light"] .account-channel-strip {
        background: #fafafa;
        border-color: #000000;
      }
      .account-channel-strip:hover {
        transform: translate(-1px, -1px);
        box-shadow: 4px 4px 0 var(--pd-shadow-ink, #000);
      }
      .strip-identity-left {
        display: flex;
        align-items: center;
        gap: 10px;
        flex: 1 1 220px;
        min-width: 0;
      }
      .priority-controls {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .p-arrow-btn {
        width: 16px;
        height: 12px;
        border: 1px solid var(--pd-border, #71717a);
        background: var(--pd-card-bg, #15161a);
        color: var(--pd-text, #f4f4f6);
        font-size: 8px;
        line-height: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        padding: 0;
      }
      [data-theme="light"] .p-arrow-btn {
        background: #ffffff;
        color: #09090b;
        border-color: #000000;
      }
      .p-arrow-btn:hover:not(:disabled) {
        background: #6ee7b7;
        color: #000000;
        border-color: #000000;
      }
      .p-arrow-btn:disabled { opacity: 0.3; cursor: not-allowed; }

      .stamp-priority-index {
        width: 28px;
        height: 28px;
        background: var(--pd-surface-3, #282a33);
        color: var(--pd-text, #f4f4f6);
        border: 1.5px solid var(--pd-border, #71717a);
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-weight: 900;
        font-size: 12px;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 1.5px 1.5px 0 var(--pd-shadow-ink, #000);
        flex-shrink: 0;
      }
      [data-theme="light"] .stamp-priority-index {
        background: #000000;
        color: #ffffff;
        border-color: #000000;
      }
      .stamp-priority-index::before {
        content: "#";
      }
      .account-name-block {
        min-width: 0;
      }
      .account-name-block h4 {
        font-size: 14.5px;
        font-weight: 800;
        margin: 0;
        color: var(--pd-text, #f4f4f6);
        overflow-wrap: anywhere;
      }
      [data-theme="light"] .account-name-block h4 {
        color: #09090b !important;
      }
      .account-sub-key {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11.5px;
        color: var(--pd-label, #a1a1aa);
        margin-top: 2px;
      }
      [data-theme="light"] .account-sub-key,
      [data-theme="light"] .account-sub-key .hint {
        color: #52525b !important;
      }

      /* PROXY JACK COMPACT DROPDOWN */
      .strip-proxy-cell {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .proxy-jack-details {
        position: relative;
        display: inline-block;
      }
      .proxy-jack-badge {
        padding: 5px 10px;
        border: 1.5px solid var(--pd-border, #71717a);
        background: var(--pd-card-bg, #15161a);
        color: var(--pd-text, #f4f4f6);
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        font-weight: 800;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        box-shadow: 1.5px 1.5px 0 var(--pd-shadow-ink, #000);
        cursor: pointer;
        user-select: none;
        list-style: none;
      }
      [data-theme="light"] .proxy-jack-badge {
        background: #ffffff;
        color: #09090b;
        border-color: #000000;
      }
      .proxy-jack-icon {
        font-weight: 900;
      }
      .proxy-jack-icon.is-pool { color: #6ee7b7; }
      [data-theme="light"] .proxy-jack-icon.is-pool { color: #065f46; }
      .proxy-jack-icon.is-manual { color: #3b82f6; }
      [data-theme="light"] .proxy-jack-icon.is-manual { color: #2563eb; }
      .proxy-jack-icon.is-direct { color: var(--pd-label, #a1a1aa); }
      [data-theme="light"] .proxy-jack-icon.is-direct { color: #52525b; }
      .proxy-jack-badge::-webkit-details-marker { display: none; }
      .proxy-jack-menu {
        position: absolute;
        top: calc(100% + 4px);
        left: 0;
        z-index: 50;
        background: var(--pd-card-bg, #15161a);
        border: 2px solid var(--pd-border, #71717a);
        box-shadow: 4px 4px 0 var(--pd-shadow-ink, #000);
        padding: 10px;
        min-width: 260px;
        max-width: calc(100vw - 48px);
      }
      [data-theme="light"] .proxy-jack-menu {
        background: #ffffff;
        border-color: #000000;
        color: #09090b;
      }
      @media (max-width: 640px) {
        .proxy-jack-menu {
          left: auto;
          right: 0;
          max-width: calc(100vw - 2rem);
          min-width: min(260px, calc(100vw - 2rem));
        }
      }
      .proxy-jack-menu-title {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11px;
        font-weight: 800;
        margin-bottom: 6px;
        text-transform: uppercase;
        color: var(--pd-label, #a1a1aa);
      }
      [data-theme="light"] .proxy-jack-menu-title {
        color: #52525b;
      }

      /* SLOT METER */
      .strip-slot-meter {
        background: var(--pd-card-bg, #15161a);
        border: 1.5px solid var(--pd-border, #71717a);
        color: var(--pd-text, #f4f4f6);
        padding: 5px 10px;
        display: flex;
        align-items: center;
        gap: 8px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        font-weight: 800;
        box-shadow: 1.5px 1.5px 0 var(--pd-shadow-ink, #000);
        flex-shrink: 0;
      }
      [data-theme="light"] .strip-slot-meter {
        background: #ffffff;
        border-color: #000000;
        color: #09090b !important;
      }
      .slot-meter-units {
        display: inline-flex;
        gap: 3px;
      }
      .meter-unit {
        width: 7px;
        height: 14px;
        background: var(--pd-surface-3, #282a33);
        border: 1px solid var(--pd-border, #71717a);
      }
      [data-theme="light"] .meter-unit {
        background: #f4f4f5;
        border: 1px solid #000000;
      }
      .meter-unit.on {
        background: #6ee7b7 !important;
        border-color: #000000 !important;
        box-shadow: 0 0 3px #6ee7b7;
      }
      [data-theme="light"] .meter-unit.on {
        background: #6ee7b7 !important;
        border-color: #000000 !important;
        box-shadow: none !important;
      }

      .strip-actions-group {
        display: flex;
        gap: 6px;
        align-items: center;
        flex-wrap: wrap;
      }

      /* STATUS TAGS */
      .tag-status {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 10.5px;
        font-weight: 900;
        text-transform: uppercase;
        padding: 4px 8px;
        border: 1.5px solid;
        box-shadow: 1.5px 1.5px 0 var(--pd-shadow-ink, #000);
        display: inline-block;
        flex-shrink: 0;
      }
      .tag-status-operational {
        background: #6ee7b7 !important;
        color: #000000 !important;
        border: 1.5px solid #000000 !important;
        font-weight: 900;
      }
      .tag-status-cooldown {
        background: #facc15 !important;
        color: #000000 !important;
        border: 1.5px solid #000000 !important;
        font-weight: 900;
      }
      .tag-status-exhausted {
        background: #7f1d1d;
        color: #f87171;
        border-color: #dc2626;
      }
      .tag-status-inactive {
        background: var(--pd-surface-3, #282a33);
        color: var(--pd-label, #a1a1aa);
        border-color: var(--pd-border, #71717a);
      }
      [data-theme="light"] .tag-status-operational {
        background: #6ee7b7 !important;
        color: #000000 !important;
        border: 1.5px solid #000000 !important;
        font-weight: 900;
      }
      [data-theme="light"] .tag-status-cooldown {
        background: #facc15 !important;
        color: #000000 !important;
        border: 1.5px solid #000000 !important;
        font-weight: 900;
      }
      [data-theme="light"] .tag-status-exhausted {
        background: #fee2e2 !important;
        color: #991b1b !important;
        border-color: #dc2626 !important;
      }
      [data-theme="light"] .tag-status-inactive {
        background: #f4f4f5 !important;
        color: #71717a !important;
        border-color: #d4d4d8 !important;
      }

      /* MODEL FLEET CATALOG */
      .model-sync-strip {
        padding: 10px 20px;
        border-bottom: 1.5px solid var(--pd-border-subtle, #383842);
        background: var(--pd-card-bg, #15161a);
      }
      .model-sync-strip .hint {
        margin-bottom: 0 !important;
      }
      [data-theme="light"] .model-sync-strip {
        background: #ffffff;
        border-bottom-color: #e4e4e7;
      }
      [data-theme="light"] .model-sync-strip .hint {
        color: #52525b !important;
      }
      .models-toolbar {
        padding: 12px 20px;
        background: var(--pd-card-bg, #15161a);
        border-bottom: 2px solid var(--pd-border, #71717a);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px 12px;
        flex-wrap: wrap;
      }
      [data-theme="light"] .models-toolbar {
        background: #ffffff;
        border-bottom-color: #000000;
      }
      .models-search-wrap {
        display: flex;
        align-items: center;
        gap: 8px;
        flex: 1 1 200px;
        max-width: 320px;
      }
      @media (max-width: 640px) {
        .models-search-wrap { max-width: 100%; flex: 1 1 100%; }
      }
      .search-cli-input {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        padding: 7px 12px;
        background: var(--pd-surface-2, #1e2026);
        border: 2px solid var(--pd-border, #71717a);
        color: var(--pd-text, #f4f4f6);
        box-shadow: 2px 2px 0 var(--pd-shadow-ink, #000);
        outline: none;
      }
      [data-theme="light"] .search-cli-input {
        background: #ffffff;
        color: #09090b;
        border-color: #000000;
      }
      .filter-pills-row {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
      }
      .filter-pill {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11px;
        font-weight: 800;
        text-transform: uppercase;
        padding: 5px 10px;
        border: 1.5px solid var(--pd-border, #71717a);
        background: var(--pd-surface-2, #1e2026);
        color: var(--pd-text, #f4f4f6);
        cursor: pointer;
        box-shadow: 1.5px 1.5px 0 var(--pd-shadow-ink, #000);
      }
      .filter-pill:hover {
        background: var(--pd-surface-3, #282a33);
      }
      .filter-pill.active {
        background: #6ee7b7;
        color: #000000;
        border-color: #000000;
        font-weight: 900;
      }
      [data-theme="light"] .filter-pill {
        background: #ffffff;
        color: #09090b;
        border: 1.5px solid #000000;
      }
      [data-theme="light"] .filter-pill:hover {
        background: #f4f4f5;
      }
      [data-theme="light"] .filter-pill.active {
        background: #6ee7b7;
        color: #000000;
        border: 1.5px solid #000000;
      }

      /* CATALOG TABLE */
      .rack-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 13.5px;
        border: none;
        background: transparent;
      }
      .rack-table th {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        font-weight: 900;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        text-align: left;
        padding: 12px 14px;
        text-wrap: balance;
        background: var(--pd-surface-2, #1e2026);
        color: var(--pd-label, #a1a1aa);
        border-bottom: 2px solid var(--pd-border, #71717a);
      }
      [data-theme="light"] .rack-table th {
        background: #f4f4f5 !important;
        border-bottom: 1.5px solid #000000 !important;
        color: #52525b !important;
      }
      .rack-table td {
        padding: 11px 14px;
        line-height: 1.45;
        border-bottom: 1.5px solid var(--pd-border-subtle, #383842);
        vertical-align: middle;
        color: var(--pd-text, #f4f4f6);
      }
      .rack-table td code {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 13px;
        padding: 3px 7px;
      }
      [data-theme="light"] .rack-table td {
        border-bottom: 1.5px solid #e4e4e7;
        color: #09090b;
      }
      [data-theme="light"] .rack-table tr.muted td {
        color: #71717a;
      }
      .rack-table tbody tr:hover {
        background: var(--pd-surface-2, #1e2026);
      }
      [data-theme="light"] .rack-table tbody tr:hover {
        background: #f8fafc;
      }
      .rack-table tbody tr:last-child td {
        border-bottom: none;
      }

      /* Netralkan ikon capability reasoning agar tidak berwarna pink/merah di samping model ID */
      .rack-table .cap-icon.is-reasoning {
        color: #a1a1aa;
      }
      [data-theme="light"] .rack-table .cap-icon.is-reasoning {
        color: #52525b;
      }
      .rack-table .cap-icon.is-vision {
        color: #38bdf8;
      }
      [data-theme="light"] .rack-table .cap-icon.is-vision {
        color: #0284c7;
      }

      .source-builtin {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        color: var(--pd-label, #a1a1aa);
      }
      [data-theme="light"] .source-builtin {
        color: #52525b !important;
      }

      /* HARDWARE ROCKER TOGGLE SWITCH */
      .rocker-toggle {
        display: inline-flex;
        border: 2px solid #71717a;
        box-shadow: 2px 2px 0 #000000;
        cursor: pointer;
        padding: 0;
        background: none;
      }
      [data-theme="light"] .rocker-toggle {
        border: 2px solid #000000;
        box-shadow: 2px 2px 0 #000000;
      }
      .rocker-opt {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11px;
        font-weight: 900;
        text-transform: uppercase;
        padding: 4px 10px;
        background: #282a33;
        color: #a1a1aa;
      }
      [data-theme="light"] .rocker-opt {
        background: #f4f4f5;
        color: #71717a;
      }
      .rocker-opt.active {
        background: #ffffff !important;
        color: #000000 !important;
      }
      [data-theme="light"] .rocker-opt.active {
        background: #000000 !important;
        color: #ffffff !important;
      }

      /* CAPABILITY BADGES */
      .tag-fusion {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 10.5px;
        font-weight: 900;
        text-transform: uppercase;
        padding: 3px 7px;
        border: 1.5px solid #000000;
        box-shadow: 1.5px 1.5px 0 #000000;
        margin-left: 6px;
        display: inline-block;
        vertical-align: middle;
      }
      .tag-vision { background: #3b82f6; color: #ffffff; }
      .tag-thinking { background: #ffb3d9; color: #000000; }
      .tag-free { background: #ccff00 !important; color: #000000 !important; border: 1.5px solid #000000 !important; }
      .tag-custom { background: #fde047 !important; color: #000000 !important; border: 1.5px solid #000000 !important; }
      [data-theme="light"] .tag-custom { background: #fde047 !important; color: #000000 !important; border: 1.5px solid #000000 !important; }
      .tag-synced { background: var(--pd-surface-3, #282a33); color: var(--pd-text, #f4f4f6); border-color: var(--pd-border, #71717a); margin-left: 0; }
      [data-theme="light"] .tag-synced { background: #f4f4f5; color: #09090b; border-color: #000000; }
      .tag-imported { background: #facc15 !important; color: #000000 !important; border: 1.5px solid #000000 !important; margin-left: 0; }
      [data-theme="light"] .tag-imported { background: #facc15 !important; color: #000000 !important; border: 1.5px solid #000000 !important; }

      /* CUSTOM CHECKBOX 18x18 NEOBRUTALIST */
      .nb-check {
        -webkit-appearance: none !important;
        appearance: none !important;
        width: 18px !important;
        height: 18px !important;
        min-width: 18px !important;
        flex-shrink: 0 !important;
        border: 2px solid var(--pd-border, #71717a) !important;
        background: var(--pd-card-bg, #15161a) !important;
        cursor: pointer !important;
        box-shadow: 1.5px 1.5px 0 var(--pd-shadow-ink, #000) !important;
        margin: 0 !important;
        padding: 0 !important;
        position: relative !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        outline: none !important;
        vertical-align: middle !important;
      }
      [data-theme="light"] .nb-check {
        border-color: #000000 !important;
        background: #ffffff !important;
      }
      .nb-check:checked {
        background: #6ee7b7 !important;
        border-color: #000000 !important;
      }
      .nb-check:checked::after {
        content: "" !important;
        display: block !important;
        width: 5px !important;
        height: 9px !important;
        border: solid #000000 !important;
        border-width: 0 2px 2px 0 !important;
        transform: rotate(45deg) !important;
        margin-top: -2px !important;
      }

      /* LOCAL ACP WORKERS STYLES */
      #acp-workers form {
        padding: 16px 20px;
        display: grid;
        gap: 14px;
      }
      #acp-workers label,
      #acp-workers .acp-check-label {
        display: inline-flex !important;
        align-items: center !important;
        gap: 10px !important;
        cursor: pointer !important;
        user-select: none !important;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
        font-size: 13px !important;
        font-weight: 700 !important;
        color: var(--pd-text, #f4f4f6) !important;
        margin: 0 !important;
      }
      [data-theme="light"] #acp-workers label,
      [data-theme="light"] #acp-workers .acp-check-label {
        color: #09090b !important;
      }
      #acp-workers input[type="checkbox"] {
        width: 18px !important;
        height: 18px !important;
        min-width: 18px !important;
        flex-shrink: 0 !important;
        margin: 0 !important;
      }
      #acp-workers .acp-worker-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto;
        gap: 12px;
        align-items: center;
      }
      @media (max-width: 640px) {
        #acp-workers .acp-worker-row { grid-template-columns: 1fr; align-items: stretch; }
      }
      #acp-workers .acp-worker-input {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
        font-size: 12px !important;
        padding: 8px 12px !important;
        background: var(--pd-surface-2, #1e2026) !important;
        border: 2px solid var(--pd-border, #71717a) !important;
        border-radius: 0 !important;
        color: var(--pd-text, #f4f4f6) !important;
        box-shadow: 2px 2px 0 var(--pd-shadow-ink, #000) !important;
        outline: none !important;
        width: 100% !important;
      }
      [data-theme="light"] #acp-workers .acp-worker-input {
        background: #ffffff !important;
        color: #09090b !important;
        border-color: #000000 !important;
      }
      #acp-workers .acp-worker-input:focus {
        border-color: #6ee7b7 !important;
      }
      [data-theme="light"] #acp-workers .acp-worker-input:focus {
        border-color: #000000 !important;
      }
      #acp-workers .hint {
        font-size: 12px;
        color: var(--text-muted);
        line-height: 1.45;
        margin: 0;
      }
      [data-theme="light"] #acp-workers .hint {
        color: #52525b;
      }

      /* SUBNAV & HIGHLIGHTS */
      .subnav-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 14px;
        background: var(--pd-surface-2, #1e2026);
        border: 2px solid var(--pd-border, #71717a);
        box-shadow: 3px 3px 0 var(--pd-shadow-ink, #000);
        margin-bottom: 20px;
        flex-wrap: wrap;
        gap: 10px;
      }
      .subnav-bar .detail-subnav {
        position: static;
        margin-bottom: 0;
        padding: 0;
        background: transparent;
        border: none;
        box-shadow: none;
      }
      .subnav-bar .back-link {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        font-weight: 800;
        color: var(--pd-text, #f4f4f6);
        text-decoration: none;
        text-transform: uppercase;
        background: transparent;
        border: none;
        box-shadow: none;
        padding: 2px 4px;
      }
      .subnav-bar .back-link:hover {
        color: #6ee7b7;
        background: transparent;
        transform: none;
        box-shadow: none;
      }
      [data-theme="light"] .subnav-bar .back-link {
        color: #09090b !important;
      }
      [data-theme="light"] .subnav-bar .back-link:hover {
        color: #09090b !important;
        text-decoration: underline;
      }
      .subnav-bar .anchor-pill,
      .anchor-pill {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11px;
        font-weight: 800;
        text-transform: uppercase;
        padding: 4px 10px;
        border: 1.5px solid var(--pd-border, #71717a);
        background: var(--pd-card-bg, #15161a);
        color: var(--pd-text, #f4f4f6);
        text-decoration: none;
        box-shadow: 1.5px 1.5px 0 var(--pd-shadow-ink, #000);
      }
      [data-theme="light"] .subnav-bar .anchor-pill,
      [data-theme="light"] .anchor-pill {
        background: #f4f4f5;
        color: #09090b !important;
        border: 1.5px solid #000000;
      }
      .subnav-bar .anchor-pill:hover,
      .anchor-pill:hover {
        background: #6ee7b7;
        color: #000000 !important;
        border-color: #000000;
      }

      @media (max-width: 768px) {
        .chassis-header-top { padding: 16px; }
        .chassis-title h1, .chassis-title h2 { font-size: 18px; }
        .block-header-strip { padding: 10px 14px; }
        .channel-strips-wrapper { padding: 12px 14px; }
        .models-toolbar { padding: 10px 14px; }
        .rack-table th, .rack-table td { padding: 10px 12px; }
        .account-channel-strip { align-items: flex-start; }
        .strip-identity-left { flex: 1 1 100%; }
      }
    `;
