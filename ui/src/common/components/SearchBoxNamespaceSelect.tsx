import SelectBox from './SelectBox';
import { SEARCH_BOX_NAMESPACES } from '../../search/constants';

const SCOPE_OPTIONS = SEARCH_BOX_NAMESPACES.map((value) => ({ value }));

const SearchBoxNamespaceSelect = ({
  searchScopeName,
  onSearchScopeChange,
}: {
  searchScopeName: string;
  onSearchScopeChange: Function;
}) => (
  <SelectBox
    listHeight={400}
    classNames={{ popup: { root: 'header-dropdown' } }}
    onChange={onSearchScopeChange}
    value={searchScopeName}
    options={SCOPE_OPTIONS}
    popupRender={(menu: React.ReactElement) => <div translate="no">{menu}</div>}
    style={{ height: '40px' }}
  />
);

export default SearchBoxNamespaceSelect;
