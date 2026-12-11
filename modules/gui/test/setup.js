// What the page defines before the application loads (index.html): analytics calls reach gtag whether or not Google
// Analytics itself loads.
window.gtag = () => {}

// React's act() owns updates in this test environment.
globalThis.IS_REACT_ACT_ENVIRONMENT = true
