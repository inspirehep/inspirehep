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

/**
 * 407 (Proxy Authentication Required) is returned by a proxy on the user's network,
 * never by INSPIRE, so there is nothing for us to fix.
 */
function dropProxyAuthRequiredErrors(event) {
  const value = event.exception?.values?.[0]?.value;
  if (/^Request failed with status code 407$/.test(value)) {
    return null;
  }
  return event;
}

/**
 * Some script injected in the page (not ours, not a bundled dependency) dispatches a
 * fake `unhandledrejection` CustomEvent on window. A real rejection is a trusted
 * PromiseRejectionEvent, so `isTrusted: false` identifies these. They have no stack
 * and no reason, so there is nothing actionable in them.
 */
function dropSyntheticUnhandledRejections(event) {
  const type = event.exception?.values?.[0]?.type;
  // eslint-disable-next-line no-underscore-dangle
  const serialized = event.extra?.__serialized__;
  if (type === 'CustomEvent' && serialized?.isTrusted === false) {
    return null;
  }
  return event;
}

function beforeSend(event) {
  return (
    dropGoogleIosInjectedErrors(event) &&
    dropProxyAuthRequiredErrors(event) &&
    dropSyntheticUnhandledRejections(event)
  );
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
    /^(Error: )?uncaught exception: undefined$/,
    /^(TypeError: )?Failed to resolve module specifier/,
  ],
  denyUrls: [
    /^chrome-extension:\/\//i,
    /^moz-extension:\/\//i,
    /^safari-(web-)?extension:\/\//i,
    /^\/\/hidden\/$/,
  ],
  beforeSend,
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
