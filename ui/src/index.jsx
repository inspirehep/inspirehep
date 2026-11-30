import 'resize-observer-polyfill/dist/ResizeObserver.global';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';

import { HistoryRouter as Router } from 'redux-first-history/rr6';
import 'antd/dist/reset.css';
import 'tachyons';
import * as Sentry from '@sentry/browser';
import { Idle } from 'idlejs';

import { unregister as unregisterServiceWorker } from './registerServiceWorker';
import createStore, { getReduxHistory } from './store';
import App from './App';
import ErrorAppCrash from './errors/components/ErrorAppCrash';
import ErrorBoundary from './common/components/ErrorBoundary';
import { injectTrackerToHistory, getClientId } from './tracker';
import { getConfigFor } from './common/config';
import { userInactive } from './actions/user';

/**
 * Chrome iOS (CriOS) and the Google app (GSA) inject their own minified scripts in the page
 * (probably the automatic translation of pages in a foreign locale). They throw errors
 * with 2-3 characters messages and no frame in our bundle. We drop only those exact messages
 * on those browsers, so real errors are still reported.
 */
const GOOGLE_IOS_USER_AGENT = /CriOS|GSA\//;
const GOOGLE_IOS_INJECTED_ERRORS = ['ra', 'Na', 'Ma`prod'];

function dropGoogleIosInjectedErrors(event) {
  const value = event.exception?.values?.[0]?.value;
  if (
    GOOGLE_IOS_USER_AGENT.test(navigator.userAgent) &&
    GOOGLE_IOS_INJECTED_ERRORS.includes(value)
  ) {
    return null;
  }
  return event;
}

Sentry.init({
  dsn: getConfigFor('REACT_APP_SENTRY_DSN'),
  release: import.meta.env.VITE_APP_VERSION,
  environment: getConfigFor('REACT_APP_SENTRY_ENVIRONMENT'),
  ignoreErrors: [
    'ResizeObserver loop limit exceeded',
    'ResizeObserver loop completed with undelivered notifications',
    /Object Not Found Matching Id:\d+, MethodName:update, ParamCount:\d+/,
    /Invalid call to runtime\.sendMessage\(\)\. Tab not found\./,
    /^(TypeError: )?Load failed$/,
  ],
  denyUrls: [
    /^chrome-extension:\/\//i,
    /^moz-extension:\/\//i,
    /^safari-(web-)?extension:\/\//i,
    /^\/\/hidden\/$/,
  ],
  beforeSend: dropGoogleIosInjectedErrors,
});
Sentry.setUser({ id: getClientId() });

const store = createStore();

/**
 * The "ResizeObserver loop limit exceeded" error means that `ResizeObserver` was not
 * able to deliver all observations within a single animation frame. It doesn't break
 * the functionality of the application. The W3C considers converting this error to a warning:
 * https://github.com/w3c/csswg-drafts/issues/5023
 * We can safely ignore it in the production environment to avoid hammering Sentry and other
 * libraries relying on `window.addEventListener('error', callback)`.
 */
if (typeof window !== 'undefined') {
  window.addEventListener('error', (error) => {
    const isResizeObserverLoopError =
      error.message === 'ResizeObserver loop limit exceeded' ||
      error.message ===
        'ResizeObserver loop completed with undelivered notifications';

    if (process.env.NODE_ENV === 'production' && isResizeObserverLoopError) {
      error.stopImmediatePropagation();
    }
  });
}

const container = document.getElementById('root');
const root = createRoot(container);
root.render(
  <ErrorBoundary renderError={() => <ErrorAppCrash />}>
    <Provider store={store}>
      <Router history={injectTrackerToHistory(getReduxHistory())}>
        <App />
      </Router>
    </Provider>
  </ErrorBoundary>
);

unregisterServiceWorker();

new Idle()
  .whenNotInteractive()
  .within(30)
  .do(() => store.dispatch(userInactive()))
  .start();
