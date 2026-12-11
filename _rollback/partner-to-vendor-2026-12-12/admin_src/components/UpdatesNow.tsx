import Icon from "./ui/Icon";

/** One sentence of the preview: lit when something happens, grey when it is switched off. */
export interface NowLine { on: boolean; text: string; quote?: string }

/** The right-hand side of an Updates page: what the switches on the left mean, in plain words, as they are changed. */
export default function UpdatesNow({ lines }: { lines: NowLine[] }) {
  return (
    <aside className="up-now" aria-label="Preview of these settings">
      <h4><Icon name="eye" size={15} />Live preview</h4>
      <ul>
        {lines.length ? lines.map((line, i) => (
          <li key={i} className={line.on ? "is-on" : ""}>
            <span>{line.text}</span>
            {line.quote ? <q>{line.quote}</q> : null}
          </li>
        )) : <li><span>Loading…</span></li>}
      </ul>
    </aside>
  );
}
