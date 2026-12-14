const React = require('react');
const Icon = () => React.createElement('Icon');
module.exports = new Proxy({}, { get: () => Icon });
