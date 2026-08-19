var React = require('react');

var overlayStyle = {
  position: 'fixed',
  inset: '0',
  pointerEvents: 'none',
  zIndex: '2147483000'
};

var LookHereOverlayRoot = function LookHereOverlayRoot() {
  var ref = React.useRef(null);
  React.useEffect(function () {
    var node = ref.current;
    if (!node) return;
    var hostApi = globalThis.InlineAIContentHost;
    if (hostApi) {
      hostApi.setMountRoot(node);
    }
  }, []);
  return React.createElement('div', { ref: ref, style: overlayStyle });
};
