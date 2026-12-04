// Language of the shared formatters. English by default (the mobile app). The website registers its own language module
// (user/web/src/i18n) so dates and durations follow the rider's chosen language there.
type Vars = Record<string, string | number>;
interface LocaleHooks {
  translate: (text: string, vars?: Vars) => string;
  dateLocale: () => string;
}

let hooks: LocaleHooks = {
  translate: (text, vars) => (vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text),
  dateLocale: () => 'en-IN',
};

export const setLocaleHooks = (next: LocaleHooks) => {
  hooks = next;
};
export const translate = (text: string, vars?: Vars) => hooks.translate(text, vars);
export const dateLocale = () => hooks.dateLocale();
