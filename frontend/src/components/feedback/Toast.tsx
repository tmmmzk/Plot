import { useT } from "../../i18n";
import { faCheck, faCircleExclamation, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

import { IconButton } from "../ui";
import { cx } from "../../lib/cx";
import styles from "./Toast.module.css";

type ToastTone = "success" | "error";

type ToastItem = {
  closing: boolean;
  id: number;
  message: string;
  tone: ToastTone;
};

type ToastContextValue = {
  showToast: (message: string, tone?: ToastTone) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);
  const timers = useRef(new Map<number, number>());

  const removeToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const dismissToast = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.current.delete(id);
    setToasts((current) => current.map((toast) => toast.id === id ? { ...toast, closing: true } : toast));
  }, []);

  const showToast = useCallback((message: string, tone: ToastTone = "success") => {
    const id = ++nextId.current;
    setToasts((current) => [...current, { closing: false, id, message, tone }]);
    timers.current.set(id, window.setTimeout(() => dismissToast(id), 4500));
  }, [dismissToast]);

  useEffect(() => () => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current.clear();
  }, []);

  return (
    <ToastContext value={{ showToast }}>
      {children}
      <div aria-label={t("common.toast.notifications")} className={styles.viewport}>
        {toasts.map((toast) => (
          <div
            className={cx(styles.toast, toast.tone === "error" && styles.isError, toast.closing && styles.isClosing)}
            key={toast.id}
            role={toast.tone === "error" ? "alert" : "status"}
            onAnimationEnd={() => { if (toast.closing) removeToast(toast.id); }}
          >
            <span className={styles.icon}><FontAwesomeIcon icon={toast.tone === "error" ? faCircleExclamation : faCheck} /></span>
            <p>{toast.message}</p>
            <IconButton label={t("common.toast.closeNotification")} onClick={() => dismissToast(toast.id)}><FontAwesomeIcon icon={faXmark} /></IconButton>
          </div>
        ))}
      </div>
    </ToastContext>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used within ToastProvider");
  return context;
}
