package com.bookstore;

/** An error that maps directly to an HTTP status and a {"error": message} body. */
public class HttpError extends RuntimeException {
    private final int status;

    public HttpError(int status, String message) {
        super(message);
        this.status = status;
    }

    public int status() {
        return status;
    }
}
