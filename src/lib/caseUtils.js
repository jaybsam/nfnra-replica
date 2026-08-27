function camelToSnake(str) {
  const withUnderscores = str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  return withUnderscores.replace(/^_/, '');
}

module.exports = { camelToSnake };
