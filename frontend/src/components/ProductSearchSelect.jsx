import { useEffect, useId, useMemo, useRef, useState } from 'react';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function filterProducts(products, query) {
  const term = query.trim().toLowerCase();
  if (!term) return products;
  return products.filter((product) => {
    const name = (product.product_name || '').toLowerCase();
    const category = (product.category_name || '').toLowerCase();
    const description = (product.description || '').toLowerCase();
    return name.includes(term) || category.includes(term) || description.includes(term);
  });
}

function highlightText(text, query) {
  const source = text == null ? '' : String(text);
  const needle = query.trim();
  if (!needle || !source) return source;
  const matcher = new RegExp(escapeRegExp(needle), 'ig');
  const nodes = [];
  let last = 0;
  let key = 0;
  for (const match of source.matchAll(matcher)) {
    const index = match.index ?? 0;
    if (index > last) nodes.push(source.slice(last, index));
    nodes.push(
      <mark key={key} className="product-search-mark">
        {match[0]}
      </mark>
    );
    key += 1;
    last = index + match[0].length;
  }
  if (!nodes.length) return source;
  if (last < source.length) nodes.push(source.slice(last));
  return nodes;
}

function descriptionPreview(description, query) {
  const source = String(description || '').replace(/\s+/g, ' ').trim();
  if (!source) return '';
  const needle = query.trim().toLowerCase();
  const index = needle ? source.toLowerCase().indexOf(needle) : -1;
  if (index <= 48) return source;
  const start = Math.max(0, index - 28);
  const end = Math.min(source.length, index + needle.length + 90);
  return `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`;
}

export default function ProductSearchSelect({
  id = 'product_id',
  products,
  value,
  onSelect,
  required = false,
}) {
  const listId = useId();
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const selected = products.find((product) => String(product.id) === String(value));
  const selectedName = selected?.product_name || '';
  const searchQuery = dirty ? query : '';
  const matches = useMemo(() => filterProducts(products, searchQuery), [products, searchQuery]);

  useEffect(() => {
    if (!open) {
      setQuery(selectedName);
      setDirty(false);
    }
  }, [open, selectedName]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.setCustomValidity(query.trim() && !value ? 'Select a product from the list.' : '');
  }, [query, value]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const option = rootRef.current?.querySelector('[data-active="true"]');
    option?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, matches.length]);

  const choose = (product) => {
    onSelect(product);
    setQuery(product.product_name || '');
    setOpen(false);
  };

  const showAll = () => {
    setDirty(false);
    setOpen(true);
    const current = products.findIndex((product) => String(product.id) === String(value));
    setActiveIndex(current >= 0 ? current : 0);
  };

  const onQueryChange = (event) => {
    const next = event.target.value;
    setQuery(next);
    setDirty(true);
    setOpen(true);
    setActiveIndex(0);
    if (!next.trim() && value) onSelect(null);
  };

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) showAll();
      else setActiveIndex((index) => Math.min(index + 1, Math.max(matches.length - 1, 0)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) showAll();
      else setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      if (matches[activeIndex]) choose(matches[activeIndex]);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className={`product-search ${open ? 'is-open' : ''}`} ref={rootRef}>
      <input
        ref={inputRef}
        id={id}
        className="product-search-input"
        role="combobox"
        type="text"
        value={query}
        placeholder="Search by name, category, or description"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && matches[activeIndex] ? `${listId}-${matches[activeIndex].id}` : undefined}
        required={required}
        onChange={onQueryChange}
        onFocus={(event) => {
          showAll();
          requestAnimationFrame(() => event.target.select());
        }}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          if (!rootRef.current?.contains(event.relatedTarget)) setOpen(false);
        }}
      />
      {open ? (
        <div className="product-search-menu" id={listId} role="listbox" aria-label="Matching products">
          {matches.length === 0 ? (
            <div className="product-search-empty" role="status">
              No products found
            </div>
          ) : (
            matches.map((product, index) => {
              const category = product.category_name || 'Uncategorised';
              const description = descriptionPreview(product.description, searchQuery);
              const isSelected = String(product.id) === String(value);
              return (
                <button
                  key={product.id}
                  id={`${listId}-${product.id}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-active={index === activeIndex ? 'true' : 'false'}
                  className={`product-search-option ${index === activeIndex ? 'is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(product)}
                >
                  <span className="product-search-head">
                    <span className="product-search-name">{highlightText(product.product_name, searchQuery)}</span>
                    <span className="product-search-category">{highlightText(category, searchQuery)}</span>
                  </span>
                  <span className={`product-search-desc ${description ? '' : 'is-empty'}`} title={product.description || undefined}>
                    {description ? highlightText(description, searchQuery) : 'No description'}
                  </span>
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
