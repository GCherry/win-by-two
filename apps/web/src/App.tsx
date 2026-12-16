import { AppShell } from './app/AppShell.js';
import { AppProviders } from './app/providers.js';

export function App() {
  return (
    <AppProviders>
      <AppShell />
    </AppProviders>
  );
}
