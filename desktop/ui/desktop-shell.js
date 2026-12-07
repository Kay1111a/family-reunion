// Use the shared command buttons in the desktop rail and toolbar.
document.body.classList.add('desktop-app');
const desktopWidth = matchMedia('(min-width: 1024px)');
const topbar = document.querySelector('.topbar');
const brand = topbar.querySelector('.brand');
const navigation = topbar.querySelector('.top-tabs');
const appActions = topbar.querySelector('.top-actions');
const primaryAction = appActions.querySelector('.add-main');
const headingActions = document.querySelector('#heading-actions');
const rail = document.createElement('div');
rail.className = 'desktop-rail';
document.querySelector('#directory').prepend(rail);
const toolbar = document.createElement('div');
toolbar.className = 'desktop-toolbar';
headingActions.before(toolbar);
toolbar.append(headingActions);

function arrangeDesktop() {
  const wide = desktopWidth.matches;
  if (wide) {
    rail.append(brand, navigation);
    appActions.prepend(primaryAction);
    toolbar.prepend(appActions);
  } else {
    appActions.append(primaryAction);
    topbar.append(brand, navigation, appActions);
  }
  rail.hidden = !wide;
  topbar.hidden = wide;
}
desktopWidth.addEventListener('change', arrangeDesktop);
arrangeDesktop();
