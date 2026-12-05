// The suggestions themselves: shortcuts, saved and recent places, popular cities and the
// State › District › City › Area tree. Used by the full-screen search page and the desktop dropdown.
import { Fragment, type ReactNode } from 'react';
import { directory, KIND_LABEL, norm, type TreeRow } from './model';
import { PlaceIcon } from './PlaceIcon';
import type { Suggestions } from './usePlaceSuggestions';
import { useT, type Translate } from '@/i18n';

export interface Shortcut {
  id: 'current' | 'map';
  title: string;
  subtitle: string;
  busy?: boolean;
  onClick: () => void;
}

/** Bolds the part of a name that matches what is typed. */
function Marked({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  const at = q.length >= 2 ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

/** "6 towns" / "9 areas" under a branch. */
function countLabel(row: TreeRow, t: Translate): string {
  const n = row.node.children?.length ?? 0;
  if (!n) return '';
  const word = row.node.kind === 'state' ? (row.node.children?.some((c) => c.kind === 'district') ? 'district' : 'place') : row.node.kind === 'district' ? 'place' : 'area';
  if (word === 'district') return n === 1 ? t('1 district') : t('{n} districts', { n });
  if (word === 'place') return n === 1 ? t('1 place') : t('{n} places', { n });
  return n === 1 ? t('1 area') : t('{n} areas', { n });
}

export function SuggestionList({
  model,
  query,
  active,
  idPrefix,
  shortcuts,
  selectedId,
  onActive,
  onPick,
  notices,
}: {
  model: Suggestions;
  query: string;
  /** Index into `model.rows` highlighted by the arrow keys; -1 for none. */
  active: number;
  idPrefix: string;
  shortcuts: Shortcut[];
  selectedId?: string;
  onActive?: (i: number) => void;
  onPick: (row: TreeRow) => void;
  notices?: ReactNode;
}) {
  let index = -1;
  const q = query.trim();
  const t = useT();

  const press = (row: TreeRow) => (row.node.place ? onPick(row) : model.toggle(row));

  const renderRow = (row: TreeRow, tree: boolean, plain: boolean) => {
    index += 1;
    const i = index;
    const { node } = row;
    const branch = !node.place;
    const count = countLabel(row, t);
    // A town already carries its district and state in the tree, so its second line says what kind of place it is.
    // (Kind labels are translated; an address passes through unchanged.)
    const sub = branch ? count : t(node.subtitle ?? (tree ? KIND_LABEL[node.kind] : '') ?? '');
    const alias = q.length >= 2 && node.aka?.length && !norm(node.title).includes(norm(q)) ? node.aka.find((a) => norm(a).startsWith(norm(q))) : undefined;
    return (
      <div
        key={node.id}
        className={`ps-row ${branch ? 'ps-row--branch' : ''} ${row.depth ? 'ps-row--child' : ''} ${i === active ? 'is-active' : ''} ${node.place && selectedId === node.place.id ? 'is-selected' : ''}`}
        data-kind={node.kind}
        data-i={i}
        onMouseEnter={() => onActive?.(i)}
      >
        {row.depth > 0 ? (
          <span className="ps-guides" aria-hidden="true">
            {row.guides.map((on, g) => (
              <i key={g} className={on ? 'ps-guide ps-guide--line' : 'ps-guide'} />
            ))}
            <i className={`ps-guide ps-guide--elbow ${row.last ? 'is-last' : ''}`} />
          </span>
        ) : null}
        <div
          id={`${idPrefix}-${i}`}
          role="option"
          aria-selected={i === active}
          aria-expanded={branch ? row.open : undefined}
          tabIndex={-1}
          className="ps-row__main"
          onClick={() => press(row)}
        >
          <span className="ps-ico">
            <PlaceIcon kind={plain ? 'place' : node.kind} />
          </span>
          <span className="ps-row__text">
            <strong>
              <Marked text={node.title} query={q} />
              {alias ? <em> ({alias})</em> : null}
            </strong>
            {sub ? <small>{sub}</small> : null}
          </span>
          {tree && (node.kind === 'state' || node.kind === 'district' || node.kind === 'main') ? <span className="ps-tag">{t(KIND_LABEL[node.kind] ?? '')}</span> : null}
          {branch && row.expandable ? (
            <span className={`ps-plus ${row.open ? 'is-open' : ''}`} aria-hidden="true" />
          ) : null}
        </div>
        {!branch && row.expandable ? (
          <button
            type="button"
            tabIndex={-1}
            className={`ps-more ${row.open ? 'is-open' : ''}`}
            aria-expanded={row.open}
            aria-label={t(row.open ? 'Hide places in {name}' : 'Show places in {name}', { name: node.title })}
            title={t(row.open ? 'Hide places in {name}' : 'Show places in {name}', { name: node.title })}
            onClick={() => model.toggle(row)}
          >
            <span className={`ps-plus ${row.open ? 'is-open' : ''}`} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    );
  };

  return (
    <>
      {notices}
      {shortcuts.length ? (
        <div className="ps-shortcuts">
          {shortcuts.map((s) => (
            <button key={s.id} type="button" className="ps-shortcut" data-kind={s.id} onClick={s.onClick} disabled={s.busy}>
              <span className="ps-ico">{s.busy ? <span className="spinner" aria-hidden="true" /> : <PlaceIcon kind={s.id} />}</span>
              <span className="ps-row__text">
                <strong>{t(s.title)}</strong>
                <small>{t(s.subtitle)}</small>
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {model.sections.map((s) => (
        <Fragment key={s.id}>
          {s.title ? (
            <p className="ps-head" role="presentation">
              {t(s.title)}
            </p>
          ) : null}
          {s.id === 'browse' ? (
            <div className="ps-tabs" role="group" aria-label={t('State')}>
              {directory().map((st) => (
                <button key={st.id} type="button" className={`ps-tab ${st.id === model.stateTab ? 'is-on' : ''}`} aria-pressed={st.id === model.stateTab} onClick={() => model.setStateTab(st.id)}>
                  {st.title}
                </button>
              ))}
            </div>
          ) : null}
          {s.layout === 'chips' ? (
            <div className="ps-chips">
              {s.rows.map((row) => {
                index += 1;
                const i = index;
                return (
                  <button
                    key={row.node.id}
                    id={`${idPrefix}-${i}`}
                    type="button"
                    role="option"
                    aria-selected={i === active}
                    tabIndex={-1}
                    className={`ps-chip ${i === active ? 'is-active' : ''}`}
                    data-kind={row.node.kind}
                    data-i={i}
                    title={row.node.subtitle}
                    onMouseEnter={() => onActive?.(i)}
                    onClick={() => onPick(row)}
                  >
                    <PlaceIcon kind={row.node.kind} size={16} />
                    <span>{row.node.title}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className={`ps-list ${s.layout === 'tree' ? 'ps-list--tree' : ''} ${s.id === 'results' ? 'ps-list--results' : ''}`}>{s.rows.map((row) => renderRow(row, s.layout === 'tree', s.id === 'results'))}</div>
          )}
        </Fragment>
      ))}

      {model.searching ? (
        <div className="ps-loading" role="status">
          <span className="sr-only">{t('Searching…')}</span>
          <i />
          <i />
          <i />
        </div>
      ) : model.status ? (
        <div className="ps-empty" role="status">
          <PlaceIcon kind="search" size={22} />
          <p>{t(model.status)}</p>
          {model.failed ? (
            <button type="button" className="ps-tab is-on" onClick={model.retry}>
              {t('Try again')}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
