// CloudFront Function (cloudfront-js-2.0) on every viewer request.
// __PRIMARY__ and __REDIRECTS__ are filled in at synth time; __SPA__ is "true" for the React app.
var PRIMARY = '__PRIMARY__';
var REDIRECTS = '__REDIRECTS__'.split(',');
var SPA = '__SPA__' === 'true';

function handler(event) {
  var request = event.request;
  var host = request.headers.host ? request.headers.host.value : '';

  // www.clickque.app -> clickque.app, keeping the path
  if (host && host !== PRIMARY && REDIRECTS.indexOf(host) !== -1) {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: { location: { value: 'https://' + PRIMARY + request.uri } },
    };
  }

  var last = request.uri.substring(request.uri.lastIndexOf('/') + 1);
  if (SPA) {
    // App routes like /e/abc or /dashboard have no file: let React Router handle them.
    if (last.indexOf('.') === -1) request.uri = '/index.html';
  } else if (request.uri.endsWith('/')) {
    request.uri += 'index.html';
  }
  return request;
}
