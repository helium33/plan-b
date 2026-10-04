import { useEffect, useRef, type ReactNode } from 'react';

import { useLanguage } from '@/app/hooks/use-language';
import { LANGUAGE_META } from '@/app/i18n';
import { updatePushLanguage } from '@/lib/push';

/**
 * Mirrors the active language onto <html lang>, which is what drives the
 * Burmese font stack and taller line-height in `fonts.css` — plus screen-reader
 * pronunciation and Chrome's "translate this page" prompt.
 *
 * A switch after the first render also re-registers this device's
 * notifications, so they arrive in the language the person now reads.
 */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const { language } = useLanguage();

  const first = useRef(true);

  useEffect(() => {
    document.documentElement.lang = LANGUAGE_META[language].htmlLang;
    if (first.current) {
      first.current = false;
      return;
    }
    void updatePushLanguage(language);
  }, [language]);

  return <>{children}</>;
}
