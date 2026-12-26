import { useRef } from 'react';
import { Icon } from './Icon.jsx';

/** WAI-ARIA tabs: arrow keys, Home and End move between tabs. Panels live elsewhere on the page. */
export function Tabs({ label, tabs, active, onChange, className = '' }) {
  const refs = useRef({});
  const onKeyDown = (event) => {
    const i = tabs.findIndex((t) => t.id === active);
    const next = {
      ArrowRight: (i + 1) % tabs.length,
      ArrowLeft: (i - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onChange(tabs[next].id);
    refs.current[tabs[next].id].focus();
  };
  return (
    <div className={`tabs ${className}`} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((t) => (
        <button
          key={t.id}
          ref={(el) => { refs.current[t.id] = el; }}
          type="button"
          role="tab"
          id={`tab-${t.id}`}
          aria-selected={active === t.id}
          aria-controls={`panel-${t.id}`}
          tabIndex={active === t.id ? 0 : -1}
          onClick={() => onChange(t.id)}
        >
          <Icon name={t.icon ?? t.id} />
          <span>{t.label}</span>
          {t.badge && <i className="dot"><span className="sr-only">{t.badge}</span></i>}
        </button>
      ))}
    </div>
  );
}

export function Panel({ id, active, children, className = '', label }) {
  // With a label it is always shown beside others, with no tab of its own.
  if (label) return <section id={`panel-${id}`} aria-label={label} className={`panel ${className}`}>{children}</section>;
  return (
    <section id={`panel-${id}`} role="tabpanel" aria-labelledby={`tab-${id}`} hidden={!active} className={`panel ${className}`}>
      {children}
    </section>
  );
}
