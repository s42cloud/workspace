/* jslint node:true */

import assert from 'node:assert';
import { HttpError } from '@cloudron/connect-lastmile';

export default class BoxError extends Error {
    static ACCESS_DENIED = 'Access Denied';
    static ACME_ERROR = 'Acme Error';
    static ADDONS_ERROR = 'Addons Error';
    static ALREADY_EXISTS = 'Already Exists';
    static BAD_FIELD = 'Bad Field';
    static BAD_STATE = 'Bad State';
    static BUSY = 'Busy';
    static CONFLICT = 'Conflict';
    static CRYPTO_ERROR = 'Crypto Error';
    static DATABASE_ERROR = 'Database Error';
    static DNS_ERROR = 'DNS Error';
    static DOCKER_ERROR = 'Docker Error';
    static EXTERNAL_ERROR = 'External Error'; // use this for external API errors
    static FEATURE_DISABLED = 'Feature Disabled';
    static FS_ERROR = 'FileSystem Error';
    static INACTIVE = 'Inactive'; // service/volume/mount
    static INTERNAL_ERROR = 'Internal Error';
    static INVALID_CREDENTIALS = 'Invalid Credentials'; // routes that take totp/password for further verification
    static IPTABLES_ERROR = 'IPTables Error';
    static LICENSE_ERROR = 'License Error'; // billing or subscription expired
    static LOGROTATE_ERROR = 'Logrotate Error';
    static MAIL_ERROR = 'Mail Error';
    static MOUNT_ERROR = 'Mount Error';
    static NETWORK_ERROR = 'Network Error';
    static NGINX_ERROR = 'Nginx Error';
    static NOT_FOUND = 'Not found';
    static NOT_IMPLEMENTED = 'Not implemented';
    static NOT_SIGNED = 'Not Signed';
    static NOT_SUPPORTED = 'Not Supported';
    static OPENSSL_ERROR = 'OpenSSL Error';
    static PLAN_LIMIT = 'Plan Limit';
    static SHELL_ERROR = 'Shell Error'; // exec or spawn cmd failed
    static STORAGE_ERROR = 'Storage Error';
    static TASK_ERROR = 'Task Error';
    static TIMEOUT = 'Timeout';
    static TRY_AGAIN = 'Try Again';
    static TWO_FACTOR_REQUIRED = 'Two Factor Required';

    constructor(reason, errorOrMessage, extra = {}) {
        assert.strictEqual(typeof reason, 'string');
        assert(errorOrMessage instanceof Error || typeof errorOrMessage === 'string', `string: ${errorOrMessage} type: ${typeof errorOrMessage} json: ${JSON.stringify(errorOrMessage)}`);
        assert(typeof extra === 'object');

        let message;
        let nestedError = null;

        if (typeof errorOrMessage === 'string') {
            message = errorOrMessage;
        } else if (errorOrMessage instanceof AggregateError) { //
            const messages = errorOrMessage.errors.map((e) => e.message);
            message = `${errorOrMessage.message} messages: ${messages.join(',')}`;
            nestedError = errorOrMessage;
        } else { // error object
            message = errorOrMessage.message;
            nestedError = errorOrMessage;
        }

        super(message);

        if (Error.captureStackTrace) Error.captureStackTrace(this, this.constructor);

        this.name = this.constructor.name;
        this.reason = reason;
        this.extra = { ...extra };
        if (nestedError) this.nestedError = nestedError;

        Object.assign(this, extra);
    }

    toPlainObject() {
        return {
            message: this.message,
            reason: this.reason,
            stack: this.stack,
            ...this.extra
        };
    }

    static toHttpError(error) {
        switch (error.reason) {
        case BoxError.BAD_FIELD:
            return new HttpError(400, error);
        case BoxError.LICENSE_ERROR:
        case BoxError.PLAN_LIMIT:
            return new HttpError(402, error);
        case BoxError.NOT_FOUND:
            return new HttpError(404, error);
        case BoxError.FEATURE_DISABLED:
            return new HttpError(405, error);
        case BoxError.ALREADY_EXISTS:
        case BoxError.BAD_STATE:
        case BoxError.CONFLICT:
        case BoxError.NOT_SUPPORTED:
            return new HttpError(409, error);
        case BoxError.INVALID_CREDENTIALS:
        case BoxError.TWO_FACTOR_REQUIRED:
            return new HttpError(412, error);
        case BoxError.EXTERNAL_ERROR:
        case BoxError.ACME_ERROR:
        case BoxError.NETWORK_ERROR:
        case BoxError.FS_ERROR:
        case BoxError.MOUNT_ERROR:
        case BoxError.MAIL_ERROR:
        case BoxError.DOCKER_ERROR:
        case BoxError.ADDONS_ERROR:
        case BoxError.STORAGE_ERROR:
        case BoxError.IPTABLES_ERROR:
            return new HttpError(424, error);
        case BoxError.DATABASE_ERROR:
        case BoxError.INTERNAL_ERROR:
        default:
            return new HttpError(500, error);
        }
    }
}
