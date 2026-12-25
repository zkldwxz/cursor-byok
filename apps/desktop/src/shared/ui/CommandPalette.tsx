//! Global command search, accessible from the sidebar trigger and the platform keyboard shortcut.
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { IconifyIcon } from "@iconify/react/offline";
import { useNavigate } from "react-router-dom";
import cursorIconUrl from "../assets/icons/cursor.svg";
import { api } from "../api";
import {
  callsLocation,
  type Command,
  type CommandSectionKey,
  createCommands,
  filterCommands,
  groupCommands,
  moveSelection,
} from "../commands/registry";
import { appStore } from "../store/appStore";
import { publishOperatorChange, refreshOperatorViews, useOperatorRevision } from "../store/operatorViews";
import { useResource } from "../store/useResource";
import { VirtualList } from "../virtual/VirtualList";
import type { VirtualListApi } from "../virtual/virtualTypes";
import { Icon } from "./Icon";
import { StatusBadge } from "./StatusBadge";
import {
  activityIcon,
  cilBadgeIcon,
  flatColorAreaChartIcon,
  flatColorCrystalOscillatorIcon,
  flatColorDataConfigurationIcon,
  flatColorSalesPerformanceIcon,
  flatColorSettingsIcon,
  refreshIcon,
  searchIcon,
  trashIcon,
  tuneIcon,
  windowCloseIcon,
} from "./icons";
import { useMessage } from "./message";
import styles from "./CommandPalette.module.scss";

const focusableSelector = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function focusableElements(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>(focusableSelector)]
    .filter((element) => element.getClientRects().length > 0);
}

const pageIcons: Record<string, IconifyIcon | string> = {
  "/": flatColorAreaChartIcon,
  "/calls": flatColorSalesPerformanceIcon,
  "/harness/cursor": cursorIconUrl,
  "/agent": flatColorDataConfigurationIcon,
  "/plugins": flatColorCrystalOscillatorIcon,
  "/settings": flatColorSettingsIcon,
};

function commandIcon(command: Command): { icon?: IconifyIcon; src?: string; chromatic?: boolean } {
  const pageIcon = pageIcons[command.id];
  if (pageIcon) {
    return typeof pageIcon === "string"
      ? { src: pageIcon, chromatic: true }
      : { icon: pageIcon, chromatic: true };
  }
  if (command.id === "refresh") return { icon: refreshIcon };
  if (command.id === "minimal") return { icon: tuneIcon };
  if (command.id === "clear-drills") return { icon: trashIcon };
  if (command.kind === "preset") return { icon: cilBadgeIcon };
  if (command.kind === "call") return { icon: activityIcon };
  return { icon: searchIcon };
}

function sectionLabel(key: CommandSectionKey): string {
  switch (key) {
    case "pages":
      return t("页面");
    case "actions":
      return t("操作");
    case "presets":
      return t("预设");
    case "calls":
      return t("调用记录");
  }
}

type PaletteRow =
  | { type: "section"; key: string; label: string }
  | { type: "command"; command: Command; index: number };

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const revision = useOperatorRevision(), navigate = useNavigate();
  const faults = useResource("global-faults", api.faults, revision, 10000);
  const dialogId = useId();
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.isComposing || e.repeat || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "k") {
        return;
      }
      if (!open && document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      setOpen((v) => !v);
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [open]);
  const n = faults.data?.rules.length ?? 0;
  const isMac = document.documentElement.dataset.platform === "macos";
  return (
    <>
      {(n > 0 || faults.error) && (
        <button
          type="button"
          className={styles.lamp}
          onClick={() => navigate("/harness/cursor?panel=faults")}
        >
          <StatusBadge tone="warn">{faults.error ? t("演练状态未知") : t("演练中：{count}", { count: n })}</StatusBadge>
        </button>
      )}
      <button
        type="button"
        className={styles.trigger}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        aria-keyshortcuts="Meta+K Control+K"
        title={t("命令面板")}
        aria-label={t("打开命令面板")}
        onClick={() => setOpen(true)}
      >
        <Icon icon={searchIcon} size="1.05em" className={styles.triggerIcon} />
        <span className={styles.triggerLabel}>{t("命令面板")}</span>
        <kbd className={styles.kbd} aria-hidden="true">{isMac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      {open && <PaletteDialog id={dialogId} onClose={() => setOpen(false)} />}
    </>
  );
}

function PaletteDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const navigate = useNavigate(), notify = useMessage(), revision = useOperatorRevision();
  const presets = useResource("command-presets", api.presets, revision);
  const minimal = useResource("command-minimal", () => api.minimalModeSettings(), revision);
  const [input, setInput] = useState(""), [delayed, setDelayed] = useState("");
  const [index, setIndex] = useState(0), [busy, setBusy] = useState(false), pending = useRef(false);
  const list = useRef<VirtualListApi | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef(onClose);
  const busyRef = useRef(busy);
  const listId = useId();
  closeRef.current = onClose;
  busyRef.current = busy;

  const q = input.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => setDelayed(q), 160);
    return () => window.clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape" && !busyRef.current) {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = focusableElements(dialogRef.current);
      if (!focusable.length) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable.at(-1)!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialogRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialogRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKey);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  const found = useResource(delayed || null, (signal) => api.calls({ q: delayed, limit: 5 }, signal));
  const commands: Command[] = filterCommands(
    createCommands({
      navigate,
      minimal: minimal.data?.enabled ?? null,
      presets: presets.data?.presets ?? [],
      activePreset: presets.data?.active_preset_id ?? null,
      refresh: async () => {
        await appStore.refresh();
        refreshOperatorViews();
        if (appStore.getSnapshot().error) throw new Error(appStore.getSnapshot().error!);
      },
      toggleMinimal: async () => {
        const saved = await publishOperatorChange(api.setMinimalMode(!minimal.data!.enabled));
        notify(saved.enabled ? t("已开启极简模式") : t("已关闭极简模式"));
      },
      clearFaults: async () => {
        await publishOperatorChange(api.clearFaults());
        notify(t("已清除全部演练"));
      },
      activate: async (preset) => {
        await publishOperatorChange(api.activatePreset(preset));
        await appStore.refresh();
        notify(t("已激活预设"));
      },
    }),
    q,
  );
  if (q) {
    commands.push({
      id: "search",
      label: t("搜索调用记录：{query}", { query: q }),
      kind: "search",
      run: () => navigate(callsLocation(q)),
    });
    if (delayed === q) {
      for (const call of found.data ?? []) {
        commands.push({
          id: "call:" + call.call_id,
          label: call.display_name,
          subtitle: call.call_id,
          kind: "call",
          run: () => navigate(callsLocation(call.call_id, call.call_id)),
        });
      }
    }
  }

  const sections = groupCommands(commands);
  const orderedCommands = sections.flatMap((section) => section.commands);
  const rows: PaletteRow[] = [];
  const commandRowIndex: number[] = [];
  for (const section of sections) {
    rows.push({ type: "section", key: "section:" + section.key, label: sectionLabel(section.key) });
    for (const command of section.commands) {
      const commandIndex = commandRowIndex.length;
      commandRowIndex.push(rows.length);
      rows.push({ type: "command", command, index: commandIndex });
    }
  }
  const selected = orderedCommands.length ? Math.min(index, orderedCommands.length - 1) : -1;
  const execute = async (c?: Command) => {
    if (!c || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await c.run();
      onClose();
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const move = (dir: 1 | -1) => {
    const n = moveSelection(selected, dir, orderedCommands.length);
    if (n >= 0) {
      setIndex(n);
      list.current?.scrollToIndex(commandRowIndex[n] ?? n, "auto");
    }
  };

  const listHeight = rows.length
    ? Math.min(rows.length * 38 + Math.max(0, rows.length - 1) * 2 + 12, 360)
    : 132;
  const hasPartialError = Boolean(presets.error || minimal.error || (delayed === q && found.error));

  return createPortal(
    <div
      className={styles.mask}
      onPointerDown={(e) => {
        if (!busy && e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.dragLayer} data-tauri-drag-region aria-hidden="true" />
      <div
        id={id}
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t("命令面板")}
        tabIndex={-1}
      >
        <div className={styles.searchBar}>
          <Icon icon={searchIcon} size="1.15em" className={styles.searchIcon} />
          <input
            ref={inputRef}
            className={styles.searchInput}
            role="combobox"
            aria-label={t("搜索命令或调用记录")}
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={selected >= 0 ? listId + "-" + selected : undefined}
            value={input}
            placeholder={t("搜索页面、命令或调用记录…")}
            disabled={busy}
            onChange={(e) => {
              setInput(e.target.value);
              setIndex(0);
              list.current?.scrollToTop();
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || busy) {
                return;
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                move(e.key === "ArrowDown" ? 1 : -1);
              }
              if (e.key === "Enter") {
                e.preventDefault();
                void execute(orderedCommands[selected]);
              }
            }}
          />
          {input && (
            <button
              type="button"
              className={styles.clearButton}
              aria-label={t("清空搜索")}
              disabled={busy}
              onClick={() => {
                setInput("");
                setIndex(0);
                list.current?.scrollToTop();
                inputRef.current?.focus();
              }}
            >
              <Icon icon={windowCloseIcon} size="0.95em" />
            </button>
          )}
          <button
            type="button"
            className={styles.escButton}
            aria-label={t("关闭")}
            disabled={busy}
            onClick={onClose}
          >
            <kbd className={styles.kbd}>Esc</kbd>
          </button>
        </div>

        <div id={listId} role="listbox" aria-label={t("命令结果")} className={styles.results}>
          <VirtualList
            items={rows}
            itemKey={(row) => row.type === "section" ? row.key : row.command.id}
            estimatedItemHeight={38}
            itemGap={2}
            className={`${styles.list} scroll-shadow-bottom`}
            onReady={(v) => {
              list.current = v;
            }}
            style={{ height: listHeight, maxHeight: "46vh" }}
            empty={
              <div className={styles.empty}>
                <Icon icon={searchIcon} size="1.4em" className={styles.emptyIcon} />
                <span>{t("没有匹配的命令")}</span>
              </div>
            }
          >
            {(row) => {
              if (row.type === "section") {
                return <div className={styles.sectionHeader} role="presentation">{row.label}</div>;
              }
              const c = row.command;
              const i = row.index;
              const glyph = commandIcon(c);
              const isSelected = i === selected;
              return (
                <button
                  type="button"
                  id={listId + "-" + i}
                  role="option"
                  aria-selected={isSelected}
                  tabIndex={-1}
                  className={styles.option}
                  disabled={busy}
                  onPointerMove={() => setIndex(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void execute(c)}
                >
                  <span className={styles.optionIcon} data-chromatic={glyph.chromatic ? "true" : undefined}>
                    {glyph.src
                      ? <Icon src={glyph.src} size="1.1em" />
                      : <Icon icon={glyph.icon} size="1em" />}
                  </span>
                  <span className={styles.optionText}>
                    <span className={styles.optionLabel}>{c.label}</span>
                    {c.subtitle && <span className={styles.optionSubtitle}>{c.subtitle}</span>}
                  </span>
                  <span className={styles.optionMeta}>
                    {isSelected && <kbd className={styles.enterKey} aria-hidden="true">↵</kbd>}
                  </span>
                </button>
              );
            }}
          </VirtualList>
        </div>

        {hasPartialError && (
          <div className={styles.notice} role="status">
            {t("部分命令或搜索结果暂不可用")}
          </div>
        )}

        <div className={styles.footer}>
          <div className={styles.shortcuts}>
            <span className={styles.shortcut}>
              <kbd className={styles.kbd}>↑</kbd>
              <kbd className={styles.kbd}>↓</kbd>
              <span>{t("选择")}</span>
            </span>
            <span className={styles.shortcut}>
              <kbd className={styles.kbd}>↵</kbd>
              <span>{t("执行")}</span>
            </span>
            <span className={styles.shortcut}>
              <kbd className={styles.kbd}>Esc</kbd>
              <span>{t("关闭")}</span>
            </span>
          </div>
          <span className={styles.count}>{t("{count} 项", { count: orderedCommands.length })}</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
