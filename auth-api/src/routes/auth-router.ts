import express from "express";
import { HttpError } from "../classes/HttpError.js";
import { findOrCreateUser, logFailedLogin, logLogin, signUserToken } from "../utils/loginUser.js";
import {
    createMicrosoftKeyResolver,
    getIdTokenEmail,
    resolveUserScope,
    verifyIdToken,
    type IdTokenPayload,
    type SigningKeyResolver,
} from "../utils/idToken.js";

const router = express.Router();

let keyResolver: SigningKeyResolver | null = null;
const getKeyResolver = () => keyResolver ??= createMicrosoftKeyResolver(process.env.MS_TENANT_ID ?? "");

router.post("/", async (req, res) => {
    try {
        // Verify before taking the table lock so the JWKS request does not block other logins.
        let idToken: IdTokenPayload;
        try {
            idToken = await verifyIdToken(req.body.idToken, {
                clientId: process.env.MS_CLIENT_ID ?? "",
                tenantId: process.env.MS_TENANT_ID ?? "",
            }, getKeyResolver());
        } catch (e) {
            console.log(e);
            await logFailedLogin("microsoft", "ID-tunnisteen tarkistus epäonnistui")
            throw new HttpError(401, "Error while verifying ID token, logged.")
        }

        const email = getIdTokenEmail(idToken);
        const userScope = email ? resolveUserScope(email) : null;
        if (!email || !userScope) {
            await logFailedLogin("microsoft", "Tunnuksella ei ole pääsyä OSSIin", email)
            throw new HttpError(403, "Account is not allowed to use OSSI.")
        }

        const userData = await findOrCreateUser({
            oid: idToken.oid,
            email,
            firstName: idToken.given_name,
            lastName: idToken.family_name,
            groupName: idToken.jobTitle,
            scope: userScope,
        });

        if (!userData) {
            throw new HttpError(400)
        }

        await logLogin(userData, "microsoft")
        if (userData.archived) {
            throw new HttpError(403, "Tunnuksesi ei ole käytössä. Ota yhteyttä OSSIn pääkäyttäjään.")
        }

        res.json({
            status: 200,
            success: true,
            token: signUserToken(userData),
        });
    }
    catch (error) {
        sendLoginError(res, error)
    }
})

export function sendLoginError(res: express.Response, error: unknown) {
    console.error(error)
    if (error instanceof HttpError) {
        if (error.message) {
            return res.json({
                status: error.statusCode,
                success: false,
                message: error.message
            })
        }
        return res.json({
            status: error.statusCode,
            success: false
        })
    }
    return res.json({
        status: 500,
        success: false,
        message: "Login failed."
    })
}

export const AuthRouter = router;
