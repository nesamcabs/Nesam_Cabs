// Browser-only set-up (dialogs, layout); an empty module on Android / iOS.
import './src/platform/webSetup';
// DVF-20: app errors reach the office (src/services/errorReporter.ts).
import { installErrorReporting } from './src/services/errorReporter';
import { registerRootComponent } from 'expo';

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
installErrorReporting();
registerRootComponent(App);