function notFound(res, message = 'Not Found') {
  res.status(404).json({
    data: null,
    error: { status: 404, name: 'NotFoundError', message, details: {} },
  });
}

function serverError(res, err) {
  // eslint-disable-next-line no-console
  console.error(err);
  res.status(500).json({
    data: null,
    error: { status: 500, name: 'InternalServerError', message: 'Internal Server Error', details: {} },
  });
}

module.exports = { notFound, serverError };
