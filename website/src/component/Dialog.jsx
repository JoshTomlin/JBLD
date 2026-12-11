import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export default function Dialog({ title, onClose, children, className = "", initialFocusRef }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const trigger = document.activeElement;
    const dialog = ref.current;
    dialog.showModal();
    initialFocusRef?.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (trigger && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [initialFocusRef]);
  return createPortal(
    <dialog
      ref={ref}
      className={`app_dialog ${className}`.trim()}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current?.();
      }}
      onClick={(event) => {
        if (event.target !== ref.current) return;
        const bounds = ref.current.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeRef.current?.();
      }}
    >
      <div className="dialog_heading">
        <h2>{title}</h2>
        <button type="button" className="dialog_close" aria-label={`Close ${title.toLowerCase()}`} disabled={!onClose} onClick={onClose}>×</button>
      </div>
      {children}
    </dialog>, document.body
  );
}
