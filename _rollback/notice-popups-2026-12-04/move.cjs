// The popup moves out of the header (which some pages do not render) to the top of the shell.
const fs = require('fs');
for (const f of ['Nesam_Cabs/user/web/src/components/Shell.tsx', 'People_Taxi-main/src/components/Shell.tsx', 'One_Way_Car_Rentals-main/src/components/Shell.tsx']) {
  let s = fs.readFileSync(f, 'utf8');
  const nl = s.includes('\r\n') ? '\r\n' : '\n';
  const was = /\r?\n +<StyledNotice \/>/g;
  if ((s.match(was) || []).length !== 1) throw new Error(f + ': popup line');
  s = s.replace(was, '');
  const at = /(\r?\n)( +)\{!online \? \(/g;
  if ((s.match(at) || []).length !== 1) throw new Error(f + ': offline banner line');
  s = s.replace(at, (m, br, pad) => `${br}${pad}<StyledNotice />${m}`);
  fs.writeFileSync(f, s);
  console.log('ok', f);
}
