import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * Passes an error of an async route to Express's error handlers. Express 4 does not catch a
 * rejected promise itself, and in Node 22 an unhandled rejection stops the whole service.
 */
export const asyncRoute = (handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
    (req, res, next) => {
        handler(req, res, next).catch(next);
    };
