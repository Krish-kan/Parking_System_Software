(function () {
  const script = document.createElement('script');
  script.src = '/socket.io/socket.io.js';
  script.onload = function () {
    if (!window.io) return;
    const socket = window.io();
    window._socket = socket;
    socket.on('space_update', data => window.dispatchEvent(new CustomEvent('space_update', { detail: data })));
  };
  document.head.appendChild(script);
})();