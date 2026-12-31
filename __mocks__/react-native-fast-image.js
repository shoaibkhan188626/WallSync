const React = require('react');
const { View } = require('react-native');

function FastImage(props) {
  return React.createElement(View, props);
}
FastImage.resizeMode = {
  contain: 'contain',
  cover: 'cover',
  stretch: 'stretch',
  center: 'center',
};
FastImage.priority = { low: 'low', normal: 'normal', high: 'high' };
FastImage.cacheControl = {
  immutable: 'immutable',
  web: 'web',
  cacheOnly: 'cacheOnly',
};
FastImage.preload = jest.fn(async () => []);
FastImage.clearMemoryCache = jest.fn(async () => {});
FastImage.clearDiskCache = jest.fn(async () => {});

module.exports = FastImage;
module.exports.default = FastImage;
