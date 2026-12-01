import { stringify } from 'qs';
import omit from 'lodash/omit';
import omitBy from 'lodash/omitBy';
import pickBy from 'lodash/pickBy';
import { replace, push } from 'redux-first-history';

import { shallowEqual } from '../common/utils';
import { NAMESPACE_TO_PATHNAME } from './constants';
import { fetchSearchResults, fetchSearchAggregations } from '../actions/search';

const SORT_AND_PAGINATION_PARAMS = ['sort', 'page', 'size'];

const isUiParam = (_value, key) => key.startsWith('ui-');

// `format` selects the API response serializer, the UI always needs its own
// (the `Accept` header) so it must never be forwarded from the page URL to the API.
const API_RESERVED_PARAMS = ['format'];

// FIXME: needs better name
export default class SearchHelper {
  constructor(
    namespace,
    prevState,
    state,
    dispatch,
    dueToNavigationToSearchPage
  ) {
    this.namespace = namespace;
    this.prevState = prevState;
    this.state = state;
    this.dispatch = dispatch;
    this.dueToNavigationToSearchPage = dueToNavigationToSearchPage;
  }

  /**
   * Query update is called initially for a search route
   * and which doesn't necessarily changes the query
   *
   * For example:
   * When initial location is /literature?page=1 or /literature
   * This would update query "{ page: 1 }" or "{}" which wouldn't cause
   * query to be actually because initial query is { page: 1, size: 25...}
   * however we specifically want to know this condition to trigger fetch
   * for search for the initial query.
   */
  isInitialQueryUpdate() {
    return shallowEqual(
      this.getQuery().toObject(),
      this.getBaseQuery().toObject()
    );
  }

  updateLocation() {
    const searchUrl = `${this.getPathname()}?${this.getLocationQueryString()}`;
    if (this.isInitialQueryUpdate() || this.dueToNavigationToSearchPage) {
      /**
       * Call `replace` which basically sets some extra base query params
       * that weren't part of the initial location query
       * example: `/literature?page=1` would be changed to `/literature?page=1&size=25...`
       *
       * `replace` is used instead of `push` no to create a endless loop
       * and allow "go-back" on the location history.
       * Otherwise each time we go back we would get  `/literature?page=1` which then
       * would cause `/literature?page=1&size=25...` to be pushed to the history and so on.
       */
      this.dispatch(replace(searchUrl));
    } else {
      this.dispatch(push(searchUrl));
    }
  }

  fetchSearchResults() {
    const searchUrl = `${this.getPathname()}?${this.getQueryString()}`;
    this.dispatch(fetchSearchResults(this.namespace, searchUrl));
  }

  fetchSearchAggregations(queryString = this.getAggregationsQueryString()) {
    const searchAggsUrl = `${this.getPathname()}/facets?${queryString}`;
    this.dispatch(fetchSearchAggregations(this.namespace, searchAggsUrl));
  }

  hasQueryChanged() {
    return this.getQuery() !== this.getPrevQuery();
  }

  hasQueryChangedExceptSortAndPagination() {
    return !shallowEqual(
      omit(this.getPrevQuery().toObject(), SORT_AND_PAGINATION_PARAMS),
      omit(this.getQuery().toObject(), SORT_AND_PAGINATION_PARAMS)
    );
  }

  getPathname() {
    return NAMESPACE_TO_PATHNAME[this.namespace];
  }

  getQueryString() {
    const query = this.getQuery();
    return stringify(omit(query.toJS(), API_RESERVED_PARAMS), {
      indices: false,
    });
  }

  /**
   * The browser URL is rebuilt from the search namespace query, but `ui-*`
   * params (e.g. `ui-citation-summary`) leak into that query on load and are
   * never removed (the reducer only merges). Their real source of truth is the
   * location, so when rebuilding the URL we drop any `ui-*` coming from the
   * search query and re-apply the ones currently on the location. Otherwise a
   * stale `ui-*` would reappear in the URL on every sort/pagination change.
   */
  getLocationQueryString() {
    const searchQueryWithoutUiParams = omitBy(
      this.getQuery().toJS(),
      isUiParam
    );
    const uiParamsFromLocation = pickBy(
      this.state.router.location.query || {},
      isUiParam
    );
    return stringify(
      { ...searchQueryWithoutUiParams, ...uiParamsFromLocation },
      { indices: false }
    );
  }

  getPrevQuery() {
    return this.prevState.search.getIn(['namespaces', this.namespace, 'query']);
  }

  getQuery() {
    return this.state.search.getIn(['namespaces', this.namespace, 'query']);
  }

  getBaseQuery() {
    return this.state.search.getIn(['namespaces', this.namespace, 'baseQuery']);
  }

  getAggregationsQueryString() {
    const query = {
      ...omit(this.getQuery().toJS(), API_RESERVED_PARAMS),
      ...this.getBaseAggregationsQuery().toJS(),
    };
    return stringify(query, { indices: false });
  }

  getBaseAggregationsQueryString() {
    const query = this.getBaseAggregationsQuery();
    return stringify(query.toJS(), { indices: false });
  }

  getBaseAggregationsQuery() {
    return this.state.search.getIn([
      'namespaces',
      this.namespace,
      'baseAggregationsQuery',
    ]);
  }

  isAggregationsEmpty() {
    return this.state.search
      .getIn(['namespaces', this.namespace, 'aggregations'])
      .isEmpty();
  }
}
