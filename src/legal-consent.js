import { mountLegalConsent } from '@superlexicon/sdk/ui/legal-consent';
export * from '@superlexicon/sdk/ui/legal-consent';

if (typeof document !== 'undefined' && !document.body?.hasAttribute('data-slx-app-slug')) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      if (!document.body?.hasAttribute('data-slx-app-slug')) {
        mountLegalConsent();
      }
    });
  } else {
    mountLegalConsent();
  }
}
