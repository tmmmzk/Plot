from ninja import Router

router = Router(tags=["auth"])
security_router = Router(tags=["security"])
admin_router = Router(tags=["admin"])
