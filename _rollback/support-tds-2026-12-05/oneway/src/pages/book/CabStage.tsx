import './cabStage.css';

/* The little road scene on the cab box of the Review booking ticket: a taxi that drives in, then keeps cruising.
   Decoration only, so it is hidden from screen readers; the cab name sits under it as normal text. */
export default function CabStage() {
  return (
    <span className="cabx" aria-hidden="true">
      <span className="cabx__wind"><i /><i /><i /></span>
      <span className="cabx__drive">
        <svg viewBox="0 0 64 32" width="58" height="29" focusable="false">
          <g className="cabx__body">
            <path className="cabx__beam" d="M57 20.500 64 18v9l-7-3.500z" />
            <rect className="cabx__sign" x="25" y="2" width="12" height="5" rx="1.500" />
            <path className="cabx__shell" d="M5 25v-8.500c0-1.200.5-2.200 1.500-2.900l8.300-5.4c.9-.6 1.9-.9 3-.9h19.4c1.300 0 2.5.5 3.400 1.4l6.400 6.5 8.2 1.9c1.7.4 2.8 1.800 2.8 3.500V25c0 .8-.7 1.500-1.5 1.500h-50C5.700 26.500 5 25.800 5 25z" />
            <path className="cabx__glass" d="M11.500 15.500 17 11c.4-.3.8-.5 1.300-.5H27v5zM30 10.500h7.100c.6 0 1.100.2 1.500.6l4.4 4.4H30z" />
            <path className="cabx__stripe" d="M5.500 19.500h52" />
            <rect className="cabx__lamp" x="55" y="19.500" width="3" height="3.500" rx="1" />
            <rect className="cabx__tail" x="5" y="17" width="2.500" height="4" rx="1" />
          </g>
          {[17, 46].map((x) => (
            <g key={x}>
              <circle className="cabx__tyre" cx={x} cy="26" r="5" />
              <g className="cabx__wheel">
                <circle className="cabx__rim" cx={x} cy="26" r="2.600" />
                <path className="cabx__spoke" d={`M${x - 2.6} 26h5.2M${x} 23.400v5.2`} />
              </g>
            </g>
          ))}
        </svg>
      </span>
      <span className="cabx__road" />
    </span>
  );
}
