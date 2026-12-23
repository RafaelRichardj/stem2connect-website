const search = document.querySelector('.search');
const field = search.querySelector('input');
const statusLine = document.querySelector('.status');
const groups = [...document.querySelectorAll('.group')];
const mentions = document.querySelector('.mentions');
const expand = mentions.querySelector('button');
const previewSize = 12;
const normalize = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
let expanded = false;

function updateResults() {
  const query = normalize(field.value);
  let count = 0;
  for (const group of groups) {
    let matches = 0;
    for (const item of group.querySelectorAll('li')) {
      const match = normalize(item.textContent).includes(query);
      const collapsed = group === mentions && !query && !expanded && matches >= previewSize;
      item.hidden = !match || collapsed;
      if (match) matches++;
    }
    group.hidden = !matches;
    count += matches;
  }
  statusLine.textContent = !query ? '' : count
    ? count + (count === 1 ? ' project found' : ' projects found')
    : 'No projects found. Try a shorter name or clear the search.';
  expand.hidden = Boolean(query);
  expand.setAttribute('aria-expanded', String(expanded));
  expand.textContent = expanded ? 'Show fewer mentions' : 'Show all 66 honorable mentions';
}

field.addEventListener('input', updateResults);
expand.addEventListener('click', () => {
  expanded = !expanded;
  updateResults();
  if (!expanded) mentions.scrollIntoView({ block: 'start' });
  else {
    const firstNew = mentions.querySelectorAll('li a')[previewSize];
    firstNew.focus({ preventScroll: true });
    firstNew.scrollIntoView({ block: 'nearest' });
  }
});

// In-page navigation should also work after a search has hidden a section.
for (const link of document.querySelectorAll('a[href="#honorable-mentions"],a[href="#results"]')) {
  link.addEventListener('click', () => {
    field.value = '';
    updateResults();
  });
}
search.hidden = false;
updateResults();
